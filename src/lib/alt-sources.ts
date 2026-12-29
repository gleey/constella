/**
 * Secondary character-data sources used when a series has no usable Fandom wiki.
 *
 * Constella's primary source is Fandom Community Wikis (CC-BY-SA). Some series —
 * especially licensed manhwa, small manga, and BL titles — simply have no wiki.
 * For those we fall back to:
 *
 *   1. Wikipedia  — "List of <series> characters" articles and the series'
 *                   article section tree. Text is CC-BY-SA 4.0.
 *   2. Kitsu      — a community anime/manga database with per-media character
 *                   listings plus short bios and portrait images.
 *
 * Both produce plain text that is then handed to the same AI extraction
 * pipeline (Gemini/Groq/OpenRouter) used for Fandom wikitext, so the temporal
 * chapter-bounding contract is identical regardless of the source.
 */

import { cacheGet, cacheSet } from "./api-cache";
import { isPlaceholderName, resolveCharacterName } from "./name-resolution";

const WIKIPEDIA_API = "https://en.wikipedia.org/w/api.php";
const KITSU_API = "https://kitsu.io/api/edge";
const TENRAI_API = "https://api.tenrai.org/v1";
const JIKAN_EDGE_API = "https://jikan.lucashdo.com/v1";
const BANGUMI_API = "https://api.bgm.tv/v0";
const MAL_BASE = "https://myanimelist.net";
const SHIKIMORI_BASE = "https://shikimori.io";

/** Scraped/unofficial hosts get the same circuit breaker on block/outage. */
const ALT_HOST_FAILURE_COOLDOWN_MS = 10 * 60 * 1000;
let malUnavailableUntil = 0;
let shikimoriUnavailableUntil = 0;
let tenraiUnavailableUntil = 0;
let jikanEdgeUnavailableUntil = 0;
/** Let each host's pacer enforce its documented rate limit (and stay under). */
function createPacer(intervalMs: number): () => Promise<void> {
  let nextAt = 0;
  return async () => {
    const now = Date.now();
    const wait = Math.max(0, nextAt - now);
    nextAt = now + wait + intervalMs;
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  };
}
/** Shikimori: <=5 rps and <=90 rpm. Tenrai: 120 rpm. jikan-edge: 60 rpm. */
const paceShikimori = createPacer(700);
const paceTenrai = createPacer(600);
const paceJikanEdge = createPacer(1100);

/**
 * Fallback lookups are repeated once per character during a lore sync, so a
 * single series would otherwise re-download the same article or Kitsu roster
 * dozens of times. Cache the expensive results for 12 hours.
 */
const ALT_CACHE_TTL = 12 * 60 * 60 * 1000;

/** Cache wrapper for a single async lookup; `null` results are cached too. */
async function cached<T>(key: string, fn: () => Promise<T | null>): Promise<T | null> {
  const hit = cacheGet<T | null>(key);
  if (hit !== null && hit !== undefined) return hit;
  const value = await fn();
  cacheSet(key, value, ALT_CACHE_TTL);
  return value;
}

const REQUEST_HEADERS = {
  "User-Agent": "SpoilerFreeMap/1.0 (character-data research; +constellamap@gmail.com)",
  Accept: "application/json",
};

/**
 * Kitsu speaks JSON:API and answers HTTP 406 unless the request advertises that
 * media type, so it needs its own header set.
 */
const KITSU_HEADERS = {
  "User-Agent": "SpoilerFreeMap/1.0 (character-data research; +constellamap@gmail.com)",
  Accept: "application/vnd.api+json",
};

const HTML_HEADERS = {
  "User-Agent": "SpoilerFreeMap/1.0 (character-data research; +constellamap@gmail.com)",
  Accept: "text/html,application/xhtml+xml",
  "Accept-Language": "en-US,en;q=0.8",
};

async function fetchJson(
  url: string,
  timeoutMs = 8000,
  headers: Record<string, string> = REQUEST_HEADERS,
): Promise<unknown | null> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers, signal: controller.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

interface TextFetchResult {
  ok: boolean;
  status: number;
  text: string;
}

async function fetchText(
  url: string,
  timeoutMs = 10000,
  headers: Record<string, string> = HTML_HEADERS,
): Promise<TextFetchResult> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers, signal: controller.signal });
    const text = await res.text();
    return { ok: res.ok, status: res.status, text };
  } catch {
    return { ok: false, status: 0, text: "" };
  } finally {
    clearTimeout(timeoutId);
  }
}

/** Network error, block, rate limit, or 5xx should stop hammering a host. */
function isHostFailure(status: number): boolean {
  return status === 0 || status === 403 || status === 429 || status >= 500;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
}

function stripHtmlTags(input: string): string {
  return decodeHtmlEntities(input.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
}

/** Normalize a title for fuzzy comparison (lowercase, ASCII, alphanumeric). */
function normTitle(raw: string): string {
  return (raw || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isNonLatin(raw: string): boolean {
  return /^[\p{Script=Han}\p{Script=Hangul}\p{Script=Katakana}\p{Script=Hiragana}\p{Script=Thai}]/u.test(raw || "");
}

/**
 * Is `candidate` a trustworthy title match for `target`?
 *
 * Single-token titles ("MIX", "Shark", "Happiness") are extremely ambiguous, so
 * they only match exactly. Multi-token titles require every meaningful token of
 * the target to be present in the candidate.
 */
function isStrongTitleMatch(target: string, candidate: string): boolean {
  const t = normTitle(target);
  const c = normTitle(candidate);
  if (!t || !c) return false;
  if (t === c) return true;

  const tTokens = t.split(" ").filter((x) => x.length > 2);
  const cTokens = c.split(" ").filter((x) => x.length > 2);

  // A one-word target must match exactly — no "Happiness" ≈ "Cyanide & Happiness".
  if (tTokens.length <= 1) return false;

  // Every meaningful target token must appear in the candidate.
  return tTokens.every((tok) => cTokens.includes(tok));
}

// ---------------------------------------------------------------------------
// Wikipedia
// ---------------------------------------------------------------------------

export interface WikipediaCharacterPage {
  /** Article title, e.g. "List of Berserk characters". */
  pageTitle: string;
  /** Article URL, for attribution. */
  url: string;
  /** Raw wikitext of the character article. */
  wikitext: string;
}

/**
 * Locate a Wikipedia character-list article for a series.
 * Tries the canonical "List of X characters" form, then the series article
 * itself (which often has a "Characters" section), then a targeted search.
 */
export async function findWikipediaCharacterPage(
  seriesTitle: string,
  synonyms: string[] = [],
): Promise<WikipediaCharacterPage | null> {
  if (!seriesTitle || isNonLatin(seriesTitle)) return null;

  const titleForms = [seriesTitle, ...synonyms].filter(
    (t): t is string => Boolean(t && t.trim()) && !isNonLatin(t),
  );
  if (titleForms.length === 0) return null;

  const cacheKey = `alt:wp:${titleForms.slice(0, 3).join("|").toLowerCase()}`;
  return cached(cacheKey, () => findWikipediaCharacterPageUncached(titleForms));
}

async function findWikipediaCharacterPageUncached(
  titleForms: string[],
): Promise<WikipediaCharacterPage | null> {
  const candidates: string[] = [];
  for (const t of titleForms.slice(0, 3)) {
    candidates.push(`List of ${t} characters`);
    candidates.push(`${t} characters`);
    candidates.push(t);
  }

  // MediaWiki accepts up to 50 pipe-separated titles per query — batch all
  // candidate titles into ONE existence check instead of ~9 sequential ones.
  const json = (await fetchJson(
    `${WIKIPEDIA_API}?${new URLSearchParams({
      action: "query",
      titles: candidates.join("|"),
      redirects: "1",
      format: "json",
      formatversion: "2",
    })}`,
  )) as { query?: { pages?: Array<{ title?: string; missing?: unknown; ns?: number }> } } | null;

  const pages = json?.query?.pages ?? [];
  // Evaluate pages in candidate order so the strongest form ("List of X
  // characters") is preferred over a bare series article.
  const orderedPages = candidates
    .map((c) => pages.find((p) => p.title?.toLowerCase() === c.toLowerCase() && p.missing === undefined && p.ns === 0))
    .filter((p): p is NonNullable<typeof p> => Boolean(p?.title));

  for (const page of orderedPages) {
    // The article title must plausibly be about this series. This rejects
    // lookalikes such as "Cyanide & Happiness" for "Happiness" or "King Shark"
    // for "Shark".
    const titleForMatch = page.title!.replace(/^list of /i, "").replace(/ characters$/i, "");
    const matchesSeries = titleForms.some((form) => isStrongTitleMatch(form, titleForMatch));
    if (!matchesSeries) continue;

    // Only accept "List of ..." pages directly; for the bare series article we
    // still need a Characters section, which is checked below.
    const wikitext = await fetchWikipediaWikitext(page.title!);
    if (!wikitext) continue;

    const isListArticle = /^list of /i.test(page.title!);
    const hasCharactersSection = /^={2,4}\s*(?:Main |Major |Recurring |Supporting )?characters\s*={2,4}/im.test(
      wikitext,
    );
    if (!isListArticle && !hasCharactersSection) continue;

    // A usable character article must enumerate cast members either as
    // structured entries (headings/definition lists) or as a prose
    // Characters section the LLM extractor can mine per character.
    const names = extractWikipediaCharacterNames(wikitext);
    const proseSection = extractWikipediaCharactersSectionText(wikitext);
    if (names.length < 3 && (proseSection?.length ?? 0) < 200) continue;

    return {
      pageTitle: page.title!,
      url: `https://en.wikipedia.org/wiki/${encodeURIComponent(page.title!.replace(/ /g, "_"))}`,
      wikitext,
    };
  }

  // Targeted search as a last resort.
  const searchJson = (await fetchJson(
    `${WIKIPEDIA_API}?${new URLSearchParams({
      action: "query",
      list: "search",
      srsearch: `intitle:"${titleForms[0]}" characters`,
      srlimit: "3",
      format: "json",
      formatversion: "2",
    })}`,
  )) as { query?: { search?: Array<{ title?: string }> } } | null;

  for (const hit of searchJson?.query?.search ?? []) {
    if (!hit.title) continue;
    const titleForMatch = hit.title.replace(/^list of /i, "").replace(/ characters$/i, "");
    if (!titleForms.some((form) => isStrongTitleMatch(form, titleForMatch))) continue;

    const wikitext = await fetchWikipediaWikitext(hit.title);
    if (!wikitext) continue;
    const names = extractWikipediaCharacterNames(wikitext);
    const proseSection = extractWikipediaCharactersSectionText(wikitext);
    if (names.length < 3 && (proseSection?.length ?? 0) < 200) continue;
    return {
      pageTitle: hit.title,
      url: `https://en.wikipedia.org/wiki/${encodeURIComponent(hit.title.replace(/ /g, "_"))}`,
      wikitext,
    };
  }

  return null;
}

/** Fetch raw wikitext of a Wikipedia article. */
export async function fetchWikipediaWikitext(pageTitle: string): Promise<string | null> {
  // `action=parse` is stricter about title encoding than `action=query`; titles
  // containing apostrophes or ampersands must be passed through URLSearchParams
  // exactly once, which is what we do here.
  const json = (await fetchJson(
    `${WIKIPEDIA_API}?${new URLSearchParams({
      action: "parse",
      page: pageTitle,
      prop: "wikitext",
      format: "json",
      formatversion: "2",
      redirects: "1",
    })}`,
    10000,
  )) as { parse?: { wikitext?: string }; error?: { info?: string } } | null;

  if (json?.parse?.wikitext) return json.parse.wikitext;

  // Fall back to action=query revisions, which resolves titles more leniently.
  const q = (await fetchJson(
    `${WIKIPEDIA_API}?${new URLSearchParams({
      action: "query",
      titles: pageTitle,
      prop: "revisions",
      rvprop: "content",
      rvslots: "main",
      redirects: "1",
      format: "json",
      formatversion: "2",
    })}`,
    10000,
  )) as {
    query?: {
      pages?: Array<{
        missing?: unknown;
        revisions?: Array<{ slots?: { main?: { content?: string } } }>;
      }>;
    };
  } | null;

  const page = q?.query?.pages?.[0];
  if (!page || page.missing !== undefined) return null;
  return page.revisions?.[0]?.slots?.main?.content ?? null;
}

/**
 * Collective / group headings that appear as list entries but are not
 * individual characters ("Komi's family", "Class Delinquents", "Teachers").
 */
const GROUP_PATTERN = new RegExp(
  "\\b(family|families|classmates?|class|teachers?|students?|others?|staff|" +
  "crew|members?|group|groups|team|teams|organization|organisation|guild|" +
  "army|soldiers?|knights?|clan|tribe|nation|kingdom|faction|cast|" +
  "protagonists?|antagonists?|supporting|minor|major|recurring|" +
  "relatives?|parents?|siblings?|children|friends|allies|enemies|" +
  "delinquents?|gang|gangs|squad|unit|division|department|company|" +
  "school|academy|institute|hospital|city|town|village|world)\\b",
  "i",
);

/**
 * Pull the display name out of a definition-list entry.
 *
 * Handles nested templates, which are extremely common:
 *   ";{{Nihongo|{{vanchor|Shōko Komi}}|古見 硝子|Komi Shōko}}"
 *   ";{{Nihongo|Himiko Agari|上理 卑美子|Agari Himiko}}"
 *   ";'''Guts'''"
 */
function extractDisplayName(entry: string): string | null {
  // Find the first {{Nihongo|...}} / {{vanchor|...}} and take its first argument,
  // tracking nested braces so inner templates are handled correctly.
  const templateStart = entry.search(/\{\{(?:Nihongo|nihongo|vanchor|Visible anchor)\s*\|/i);
  if (templateStart >= 0) {
    const afterPipe = entry.indexOf("|", templateStart) + 1;
    let depth = 0;
    let arg = "";
    for (let i = afterPipe; i < entry.length; i++) {
      const two = entry.slice(i, i + 2);
      if (two === "{{") {
        depth++;
        i++;
        continue;
      }
      if (two === "}}") {
        if (depth === 0) break;
        depth--;
        i++;
        continue;
      }
      if (entry[i] === "|" && depth === 0) break;
      arg += entry[i];
    }
    // A nested {{vanchor|Name}} still needs its own unwrapping. After the loop,
    // `arg` may look like "vanchor|Shōko Komi" or "{{vanchor|Shōko Komi}}".
    let candidate = arg.replace(/[{}]/g, "").trim();
    const innerTemplate = candidate.match(/^[A-Za-z][A-Za-z0-9 _]*\|\s*(.+)$/);
    if (innerTemplate) candidate = innerTemplate[1].trim();
    candidate = candidate.split("|")[0].trim();
    if (candidate) return candidate;
  }

  // Plain bold or bare name: ";'''Guts'''" / "; Guts".
  const plain = entry.split(/[:–—]/)[0].replace(/'''|''/g, "").replace(/\[\[|\]\]/g, "").trim();
  if (plain && !plain.startsWith("{") && !plain.startsWith("[[")) return plain;
  return null;
}

/**
 * Extract character names from a Wikipedia character article.
 *
 * Two layouts are common:
 *   1. Level-3 headings per character — "=== Guts ===" (Berserk, Naruto, ...).
 *   2. Definition-list entries — ";{{Nihongo|Shōko Komi|古見 硝子}}" or
 *      ";'''Guts'''" (Komi Can't Communicate, many newer articles).
 *
 * Both are handled so coverage is not limited to one editorial style.
 */
export function extractWikipediaCharacterNames(wikitext: string): string[] {
  const names: string[] = [];
  const seen = new Set<string>();

  // NOTE: keys are compared against `normTitle(name)`, which lowercases and
  // replaces punctuation with spaces ("Live-action film" → "live action film").
  // Every entry below is normalized the same way, otherwise hyphenated headings
  // slip through and get stored as characters.
  const SKIP = new Set([
    "main characters", "major characters", "minor characters", "supporting characters",
    "recurring characters", "characters", "cast", "voice cast", "anime", "manga",
    "adaptations", "reception", "references", "external links", "see also",
    "notes", "further reading", "bibliography", "merchandise", "media",
    "first year classmates", "second year classmates", "third year classmates",
    "teachers and other students", "family members", "other characters",
    "others", "plot", "plot summary", "story", "production", "release",
    "volume list", "volumes", "chapter list", "chapters", "music", "staff",
    "video games", "live action film", "live action", "tv drama", "television drama",
    "novel", "publication", "anime adaptation", "film", "films", "drama",
    "canon content", "video game", "gummi ship", "the new 52", "sung family",
    "publication history", "development", "themes", "legacy", "impact",
    "analysis and themes", "gendered violence and the monstrous feminine",
    "body horror and abjection", "critical reception", "voice actors",
  ].map((k) => normTitle(k)));

  const addName = (raw: string) => {
    let name = raw.trim();
    // Strip templates and emphasis that wrap names.
    name = name.replace(/\{\{[^}]*\}\}/g, " ").trim();
    name = name.replace(/\[\[|\]\]|'''|''/g, "").trim();
    // Drop trailing disambiguation parentheses: "Guts (Berserk)" → "Guts".
    name = name.replace(/\s*\([^)]*\)\s*$/, "").trim();
    name = name.replace(/\s+/g, " ").trim();
    if (!name) return;

    const key = normTitle(name);
    if (!key || SKIP.has(key)) return;
    if (name.split(/\s+/).length > 5) return;
    // Ignore anything with residual markup or reference noise.
    if (/[{}|<>]/.test(name)) return;

    // Reject group / collective headings that are not individual characters:
    // "Komi's family", "Class Delinquents", "Tadano's family", "Teachers".
    if (GROUP_PATTERN.test(key)) return;

    if (seen.has(key)) return;

    seen.add(key);
    names.push(name);
  };

  for (const line of wikitext.split("\n")) {
    // Layout 1: section heading per character.
    const heading = line.match(/^===\s*([^=]+?)\s*===$/);
    if (heading) {
      addName(heading[1]);
      continue;
    }

    // Layout 2: definition-list entry at line start.
    const def = line.match(/^;\s*(.+)$/);
    if (def) {
      const display = extractDisplayName(def[1].trim());
      if (display) addName(display);
    }
  }

  return names;
}

/**
 * Build an AI-ready text blob for one character from a Wikipedia article.
 *
 * Supports both the heading layout ("=== Guts ===" ...) and the definition-list
 * layout (";{{Nihongo|Shōko Komi|...}}" followed by ":" description lines).
 */
export function extractWikipediaCharacterSection(
  wikitext: string,
  characterName: string,
): { title: string; text: string } | null {
  const target = normTitle(characterName);
  if (!target) return null;

  const lines = wikitext.split("\n");

  // Layout 1: a heading whose text matches the character name.
  let start = -1;
  let headingLevel = 0;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(={2,5})\s*([^=]+?)\s*\1$/);
    if (!m) continue;
    const level = m[1].length;
    const heading = normTitle(m[2].replace(/\s*\([^)]*\)\s*$/, ""));
    if (heading === target || heading.startsWith(target) || target.startsWith(heading)) {
      start = i + 1;
      headingLevel = level;
      break;
    }
  }

  if (start >= 0) {
    const body: string[] = [];
    for (let i = start; i < lines.length; i++) {
      const m = lines[i].match(/^(={2,5})\s*([^=]+?)\s*\1$/);
      if (m && m[1].length <= headingLevel) break;
      body.push(lines[i]);
    }
    const text = body.join("\n").trim();
    if (text.length >= 60) return { title: characterName, text };
  }

  // Layout 2: a definition-list entry followed by ":" description lines.
  for (let i = 0; i < lines.length; i++) {
    const def = lines[i].match(/^;\s*(.+)$/);
    if (!def) continue;

    const display = extractDisplayName(def[1].trim());
    if (!display) continue;

    const candidateNorm = normTitle(display);
    if (!candidateNorm) continue;
    if (candidateNorm !== target && !candidateNorm.startsWith(target) && !target.startsWith(candidateNorm)) {
      continue;
    }

    // Collect the following ":" description lines until the next entry/heading.
    const body: string[] = [def[1]];
    for (let j = i + 1; j < lines.length; j++) {
      if (/^\s*[;=]/.test(lines[j])) break;
      body.push(lines[j]);
    }
    const text = body.join("\n").trim();
    if (text.length >= 60) return { title: characterName, text };
  }

  return null;
}

/**
 * Extract the whole prose "Characters" section from a Wikipedia article.
 *
 * Many series articles do not use per-character headings or definition lists;
 * instead the cast is described in flowing paragraphs under a single
 * "Characters" heading (wave-2 pilot: median section ≈3.5k chars, 0.0 bold
 * names on most hits). The per-character extractor above finds nothing there,
 * so the caller hands this whole section to the same targeted LLM extractor
 * used for Fandom wikitext, which isolates the requested character.
 *
 * Returns the section body (including level-3 subsections) or null when no
 * Characters heading exists or the body is too short to mine.
 */
export function extractWikipediaCharactersSectionText(wikitext: string): string | null {
  const lines = wikitext.split("\n");
  let start = -1;
  let headingLevel = 0;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(={2,5})\s*([^=]+?)\s*\1$/);
    if (!m) continue;
    const title = m[2].trim().toLowerCase();
    // Accept "Characters", "Main characters", "Major characters", etc.
    if (!/(^|\s)characters$/.test(title)) continue;
    start = i + 1;
    headingLevel = m[1].length;
    break;
  }
  if (start < 0) return null;

  const body: string[] = [];
  for (let i = start; i < lines.length; i++) {
    const m = lines[i].match(/^(={2,5})\s*([^=]+?)\s*\1$/);
    if (m && m[1].length <= headingLevel) break;
    body.push(lines[i]);
  }
  const text = body.join("\n").trim();
  return text.length >= 200 ? text : null;
}

// ---------------------------------------------------------------------------
// Kitsu
// ---------------------------------------------------------------------------

export interface KitsuCharacter {
  name: string;
  aliases: string[];
  description: string;
  imageUrl: string;
  role: string;
}

interface KitsuMediaAttributes {
  canonicalTitle?: string;
  slug?: string;
  subtype?: string;
  chapterCount?: number | null;
  startDate?: string | null;
}

/**
 * Find the Kitsu media entry matching a series title.
 *
 * Title similarity alone is not enough — short titles collide with unrelated
 * works ("Shark" → "Shark na Kanojo no Ryouiki", "MIX" → "Maker Hikoushiki
 * Hatsune Mix"). The entry must also look like the same kind of publication
 * (manga/manhwa), so novel-only or differently-shaped entries are rejected.
 */
export async function findKitsuMedia(
  seriesTitle: string,
  synonyms: string[] = [],
  expectedType: "MANGA" | "MANHWA" | "UNKNOWN" = "UNKNOWN",
): Promise<{ id: string; attributes: KitsuMediaAttributes } | null> {
  if (!seriesTitle || isNonLatin(seriesTitle)) return null;

  const titleForms = [seriesTitle, ...synonyms].filter(
    (t): t is string => Boolean(t && t.trim()) && !isNonLatin(t),
  );

  const cacheKey = `alt:kt:${expectedType}:${titleForms.slice(0, 3).join("|").toLowerCase()}`;
  return cached(cacheKey, () => findKitsuMediaUncached(seriesTitle, titleForms, expectedType));
}

async function findKitsuMediaUncached(
  seriesTitle: string,
  titleForms: string[],
  expectedType: "MANGA" | "MANHWA" | "UNKNOWN",
): Promise<{ id: string; attributes: KitsuMediaAttributes } | null> {

  // Kitsu labels each entry's publication type. A Korean manhwa catalog entry
  // must not adopt a Japanese manga of the same name (and vice versa) — that is
  // how ambiguous titles like "Happiness" get the wrong cast.
  const subtypeAllowed = (subtype: string | undefined): boolean => {
    const s = (subtype || "").toLowerCase();
    if (expectedType === "MANHWA") {
      return s === "manhwa" || s === "manhua";
    }
    if (expectedType === "MANGA") {
      return s === "manga" || s === "oneshot";
    }
    // Unknown type: accept any manga-family publication except novels.
    return s === "manga" || s === "manhwa" || s === "manhua" || s === "oneshot";
  };

  // Query the top title forms concurrently, then evaluate entries in form order
  // so the primary title keeps priority over romaji/synonym matches.
  const formsToQuery = titleForms.slice(0, 3);
  const responses = await Promise.all(
    formsToQuery.map((form) =>
      fetchJson(
        `${KITSU_API}/manga?filter[text]=${encodeURIComponent(form)}&page[limit]=5`,
        8000,
        KITSU_HEADERS,
      ) as Promise<{ data?: Array<{ id: string; attributes: KitsuMediaAttributes }> } | null>
    )
  );

  for (const json of responses) {
    for (const entry of json?.data ?? []) {
      const canonical = entry.attributes?.canonicalTitle || "";
      // Match against the primary title OR any known synonym (romaji title),
      // which is how "Goodnight Punpun" finds "Oyasumi Punpun" on Kitsu.
      if (!titleForms.some((form) => isStrongTitleMatch(form, canonical))) continue;
      if (!subtypeAllowed(entry.attributes?.subtype)) continue;

      // A title-only match on a single-word series is too weak; require that the
      // entry carries a chapter count or start date, i.e. it is a real record.
      const tTokens = normTitle(seriesTitle).split(" ").filter((t) => t.length > 2);
      if (tTokens.length <= 1) {
        const hasMetadata =
          (entry.attributes?.chapterCount ?? 0) > 0 || Boolean(entry.attributes?.startDate);
        if (!hasMetadata) continue;
      }

      return entry;
    }
  }

  return null;
}

/**
 * Fetch a media's character list from Kitsu (paginated 20 at a time).
 * Kitsu exposes a canonical name, alternate names, a short bio, and portraits.
 */
export async function fetchKitsuCharacters(
  kitsuMediaId: string,
  maxResults = 60,
): Promise<KitsuCharacter[]> {
  const cacheKey = `alt:kt-chars:${kitsuMediaId}:${maxResults}`;
  const hit = cacheGet<KitsuCharacter[]>(cacheKey);
  if (hit) return hit;

  const results: KitsuCharacter[] = [];
  let offset = 0;

  while (results.length < maxResults) {
    const json = (await fetchJson(
      `${KITSU_API}/manga/${kitsuMediaId}/characters?page[limit]=20&page[offset]=${offset}&include=character`,
      10000,
      KITSU_HEADERS,
    )) as {
      data?: Array<{ attributes?: { role?: string }; relationships?: { character?: { links?: { related?: string } } } }>;
      included?: Array<{
        attributes?: {
          canonicalName?: string;
          name?: string;
          description?: string;
          names?: string[];
          image?: { original?: string; large?: string; medium?: string };
        };
      }>;
      links?: { next?: string };
    } | null;

    if (!json) break;

    const included = json.included ?? [];
    if (included.length === 0) break;

    for (const item of included) {
      const a = item.attributes;
      if (!a) continue;
      const name = (a.canonicalName || a.name || "").trim();
      if (!name) continue;

      const rawNames = a.names;
      const aliases = (Array.isArray(rawNames) ? rawNames : [])
        .map((n) => (typeof n === "string" ? n.trim() : ""))
        .filter((n) => n && normTitle(n) !== normTitle(name));

      results.push({
        name,
        aliases,
        description: (a.description || "").trim(),
        imageUrl: a.image?.original || a.image?.large || a.image?.medium || "",
        role: "",
      });

      if (results.length >= maxResults) break;
    }

    if (!json.links?.next) break;
    offset += 20;
  }

  cacheSet(cacheKey, results, ALT_CACHE_TTL);
  return results;
}

/**
 * Fetch the full wiki-ready text for one Kitsu character (bio + attribution note).
 */
export function buildKitsuCharacterText(character: KitsuCharacter, seriesTitle: string): string {
  const parts = [
    `${character.name} is a character from ${seriesTitle}.`,
  ];
  if (character.aliases.length > 0) {
    parts.push(`Also known as: ${character.aliases.join(", ")}.`);
  }
  if (character.description) {
    parts.push(character.description);
  }
  return parts.join("\n\n");
}

// ---------------------------------------------------------------------------
// Unified fallback resolver
// ---------------------------------------------------------------------------

export type AltSourceName =
  | "wikipedia"
  | "kitsu"
  | "jikan"
  | "tenrai"
  | "jikan-edge"
  | "bangumi"
  | "mal"
  | "shikimori";

/**
 * Source roles (plan §2.1/2.2): only chapter-capable sources may write
 * chapter fields. Bangumi/Kitsu/Jikan/MAL/Shikimori are roster-only — Bangumi
 * character names are native-script (JP/CN), so it stays opt-in (`sources`
 * includes "bangumi" or BANGUMI_ROSTER=1) and never feeds lore text to the
 * extractor. MAL and Shikimori image lookups are also opt-in for backfill.
 */
export const ALT_SOURCE_META: Record<
  AltSourceName,
  { priority: number; chapterCapable: boolean; license: string }
> = {
  wikipedia: { priority: 20, chapterCapable: true, license: "CC-BY-SA-4.0" },
  bangumi: { priority: 30, chapterCapable: false, license: "gray" },
  kitsu: { priority: 40, chapterCapable: false, license: "proprietary" },
  jikan: { priority: 50, chapterCapable: false, license: "gray" },
  tenrai: { priority: 52, chapterCapable: false, license: "gray" },
  "jikan-edge": { priority: 54, chapterCapable: false, license: "gray" },
  mal: { priority: 60, chapterCapable: false, license: "proprietary" },
  shikimori: { priority: 70, chapterCapable: false, license: "gray" },
};

export interface AltCharacterSource {
  /** Where the text came from. */
  source: AltSourceName;
  /** Human-readable attribution string for the About page / logs. */
  attribution: string;
  /** Title of the source page (article or media entry). */
  pageTitle: string;
  /** Plain text handed to the AI extractor. */
  text: string;
}

/**
 * Resolve a single character's lore text from a non-Fandom source.
 *
 * Strategy: prefer Wikipedia (richer prose, section-isolatable per character),
 * then Kitsu (structured bios, good manhwa coverage). Returns null when neither
 * source has anything substantial, so the caller can fall back to pure AI
 * synthesis.
 */
export async function fetchAltCharacterText(
  seriesTitle: string,
  characterName: string,
  synonyms: string[] = [],
  expectedType: "MANGA" | "MANHWA" | "UNKNOWN" = "UNKNOWN",
): Promise<AltCharacterSource | null> {
  // 1. Wikipedia — isolate the character's own section.
  try {
    const page = await findWikipediaCharacterPage(seriesTitle, synonyms);
    if (page) {
      const section = extractWikipediaCharacterSection(page.wikitext, characterName);
      if (section && section.text.length >= 200) {
        return {
          source: "wikipedia",
          attribution: `Wikipedia, "${page.pageTitle}" (CC BY-SA 4.0)`,
          pageTitle: page.pageTitle,
          text: section.text,
        };
      }
      // Prose layout: no per-character entry. Hand the whole Characters
      // section to the targeted extractor, but only when the target name
      // actually appears in it — otherwise the call would mine relatives'
      // lore for the wrong person.
      const prose = extractWikipediaCharactersSectionText(page.wikitext);
      if (prose) {
        const hayTokens = new Set(normTitle(prose).split(" ").filter(Boolean));
        const nameTokens = normTitle(characterName).split(" ").filter(Boolean);
        if (nameTokens.length > 0 && nameTokens.every((t) => hayTokens.has(t))) {
          return {
            source: "wikipedia",
            attribution: `Wikipedia, "${page.pageTitle}" (CC BY-SA 4.0)`,
            pageTitle: page.pageTitle,
            text: prose,
          };
        }
      }
    }
  } catch {
    // Fall through to Kitsu.
  }

  // 2. Kitsu — structured per-character bio.
  try {
    const media = await findKitsuMedia(seriesTitle, synonyms, expectedType);
    if (media) {
      const chars = await fetchKitsuCharacters(media.id, 60);
      const target = normTitle(characterName);
      const match = chars.find((c) => {
        if (normTitle(c.name) === target) return true;
        return c.aliases.some((a) => normTitle(a) === target);
      });
      if (match && match.description.length >= 120) {
        return {
          source: "kitsu",
          attribution: `Kitsu, "${media.attributes?.canonicalTitle ?? seriesTitle}" character database`,
          pageTitle: match.name,
          text: buildKitsuCharacterText(match, seriesTitle),
        };
      }
    }
  } catch {
    // Nothing else to try.
  }

  return null;
}

// ---------------------------------------------------------------------------
// Bangumi (roster-only, opt-in)
// ---------------------------------------------------------------------------

export interface BangumiCharacterCandidate {
  name: string;
  aliases: string[];
  imageUrl: string;
  externalId: string;
}

/** Pure parser for GET /v0/subjects/{id}/characters payloads (testable). */
export function parseBangumiCharacters(
  json: unknown,
  maxResults = 60,
): BangumiCharacterCandidate[] {
  if (!Array.isArray(json)) return [];
  const out: BangumiCharacterCandidate[] = [];
  for (const item of json) {
    if (!item || typeof item !== "object") continue;
    const c = item as { id?: unknown; name?: unknown; images?: Record<string, unknown> };
    const name = typeof c.name === "string" ? c.name.trim() : "";
    if (!name) continue;
    const imgs = c.images ?? {};
    const imageUrl = [imgs.large, imgs.medium, imgs.grid, imgs.small]
      .find((v): v is string => typeof v === "string" && v.length > 0) ?? "";
    out.push({
      name,
      aliases: [],
      imageUrl,
      externalId: c.id != null ? String(c.id) : "",
    });
    if (out.length >= maxResults) break;
  }
  return out;
}

/** Pick the subject whose name/name_cn actually matches a known title form. */
export function pickBangumiSubject(
  data: Array<{ id?: unknown; name?: unknown; name_cn?: unknown }>,
  titles: string[],
): number | null {
  const forms = titles.filter((t) => t?.trim()).map((t) => t.trim());
  const match =
    data.find((d) =>
      [d.name, d.name_cn].some((n) => {
        if (typeof n !== "string") return false;
        const cn = normTitle(n);
        if (!cn) {
          // Non-Latin title (normTitle strips it away): raw exact match only.
          return forms.some((t) => t.trim().toLowerCase() === n.trim().toLowerCase());
        }
        return forms.some((t) => normTitle(t) === cn);
      }),
    ) ??
    data.find((d) =>
      [d.name, d.name_cn].some(
        (n) => typeof n === "string" && forms.some((t) => isStrongTitleMatch(t, n)),
      ),
    );
  return typeof match?.id === "number" ? match.id : null;
}

async function fetchBangumiJson(path: string, init?: RequestInit): Promise<unknown | null> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(`${BANGUMI_API}${path}`, {
      ...init,
      headers: { ...REQUEST_HEADERS, ...(init?.headers ?? {}) },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Roster from Bangumi subjects (manga/book type 1). Two sequential calls per
 * series, i.e. comfortably under the ≤1 rps etiquette. Names are native
 * script; callers must treat this as opt-in roster/image data only.
 */
export async function fetchBangumiCharacterRoster(
  seriesTitle: string,
  synonyms: string[] = [],
  maxResults = 60,
): Promise<BangumiCharacterCandidate[]> {
  const cacheKey = `alt:bangumi-chars:${normTitle(seriesTitle)}`;
  const hit = cacheGet<BangumiCharacterCandidate[]>(cacheKey);
  if (hit) return hit;

  const titles = [seriesTitle, ...synonyms].filter((t) => t?.trim().length >= 3).slice(0, 3);
  let results: BangumiCharacterCandidate[] = [];
  for (const title of titles) {
    // v0 search: POST /v0/search/subjects with filter.type. The legacy
    // ?subject_type=1 query param is ignored by the API and returned anime
    // subjects for manga titles (and nothing for some manhwa).
    const search = (await fetchBangumiJson("/search/subjects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ keyword: title, filter: { type: [1] }, responseGroup: "small", limit: 5 }),
    })) as { data?: Array<{ id?: unknown; name?: unknown; name_cn?: unknown }> } | null;
    const subjectId = pickBangumiSubject(search?.data ?? [], titles);
    if (!subjectId) continue;
    const chars = await fetchBangumiJson(`/subjects/${subjectId}/characters`);
    results = parseBangumiCharacters(chars, maxResults);
    if (results.length > 0) break;
  }
  cacheSet(cacheKey, results, ALT_CACHE_TTL);
  return results;
}

// ---------------------------------------------------------------------------
// MyAnimeList (roster-only, opt-in, direct HTML)
// ---------------------------------------------------------------------------

export interface MalMangaSearchResult {
  id: string;
  slug: string;
  title: string;
}

export interface MalCharacterCandidate {
  name: string;
  aliases: string[];
  imageUrl: string;
  externalId: string;
}

function decodeMalSlug(slug: string): string {
  try {
    return decodeURIComponent(slug).replace(/_/g, " ");
  } catch {
    return slug.replace(/_/g, " ");
  }
}

/** Pure parser for /manga.php search result pages. */
export function parseMalMangaSearchResults(html: string): MalMangaSearchResult[] {
  const out: MalMangaSearchResult[] = [];
  const seen = new Set<string>();
  const anchorRe =
    /<a\b[^>]*href="(?:https?:\/\/myanimelist\.net)?\/manga\/(\d+)\/([^"#?\/]+)[^"]*"[^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = anchorRe.exec(html))) {
    const [, id, slug, inner] = match;
    const title = stripHtmlTags(inner);
    if (!id || !slug || !title || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, slug, title });
  }
  return out;
}

/** Pick only an exact or strong title match from MAL search results. */
export function pickMalMangaSearchResult(
  results: MalMangaSearchResult[],
  titles: string[],
): MalMangaSearchResult | null {
  const forms = titles.map((t) => t?.trim()).filter((t): t is string => Boolean(t));
  if (forms.length === 0) return null;
  const namesOf = (result: MalMangaSearchResult) =>
    [result.title, decodeMalSlug(result.slug)].filter(Boolean);
  const exact = results.find((result) =>
    namesOf(result).some((name) => forms.some((form) => normTitle(form) === normTitle(name))),
  );
  if (exact) return exact;
  return (
    results.find((result) =>
      namesOf(result).some((name) =>
        forms.some((form) => isStrongTitleMatch(form, name)),
      ),
    ) ?? null
  );
}

function extractHtmlAttr(tag: string, name: string): string {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i");
  const match = tag.match(re);
  return match ? (match[1] ?? match[2] ?? "") : "";
}

/** MAL stores portraits as lazy 42x62 crop URLs; convert to the full image. */
function normalizeMalImageUrl(raw: string): string {
  let url = raw.trim();
  if (!url) return "";
  if (url.startsWith("//")) url = `https:${url}`;
  if (!/^https:\/\/cdn\.myanimelist\.net\//i.test(url)) return "";
  if (!/\/images\/characters\//i.test(url)) return "";
  if (/questionmark|default|placeholder/i.test(url)) return "";
  return url.replace(/\/r\/\d+x\d+\//i, "/").replace(/[?#].*$/, "");
}

function splitMalCharacterName(raw: string): { name: string; aliases: string[] } {
  if (!raw.includes(",")) return { name: raw, aliases: [] };
  const parts = raw.split(",").map((part) => part.trim()).filter(Boolean);
  if (parts.length < 2) return { name: raw, aliases: [] };
  const [last, ...rest] = parts;
  const display = `${rest.join(" ")} ${last}`.trim();
  return display && display !== raw ? { name: display, aliases: [raw] } : { name: raw, aliases: [] };
}

/** Pure parser for /manga/{id}/{slug}/characters pages. */
export function parseMalCharacterRoster(
  html: string,
  maxResults = 300,
): MalCharacterCandidate[] {
  const out: MalCharacterCandidate[] = [];
  const seen = new Set<string>();
  const blockRe =
    /<table\b[^>]*\bclass\s*=\s*"[^"]*js-manga-character-table[^"]*"[^>]*>([\s\S]*?)<\/table>/gi;
  let block: RegExpExecArray | null;
  while (out.length < maxResults && (block = blockRe.exec(html))) {
    const inner = block[1] ?? "";
    const nameMatch = inner.match(
      /<h3\b[^>]*\bclass\s*=\s*"[^"]*h3_character_name[^"]*"[^>]*>([\s\S]*?)<\/h3>/i,
    );
    if (!nameMatch) continue;
    const rawName = stripHtmlTags(nameMatch[1] ?? "");
    if (!rawName || isPlaceholderName(rawName)) continue;

    const imgTag = inner.match(/<img\b[^>]*>/i)?.[0] ?? "";
    const srcset = extractHtmlAttr(imgTag, "data-srcset");
    const firstSrcset = srcset.split(",")[0]?.trim().split(/\s+/)[0] ?? "";
    const imageUrl = [
      extractHtmlAttr(imgTag, "data-src"),
      firstSrcset,
      extractHtmlAttr(imgTag, "src"),
    ]
      .map(normalizeMalImageUrl)
      .find((url): url is string => Boolean(url));
    if (!imageUrl) continue;

    const { name, aliases } = splitMalCharacterName(rawName);
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const idMatch = inner.match(/\/character\/(\d+)(?:\/|"|\?)/);
    out.push({
      name,
      aliases,
      imageUrl,
      externalId: idMatch?.[1] ?? "",
    });
  }
  return out;
}

/** Fetch a MAL manga character roster (2 HTML requests per matched title). */
export async function fetchMalCharacterRoster(
  seriesTitle: string,
  synonyms: string[] = [],
  maxResults = 300,
): Promise<MalCharacterCandidate[]> {
  const cacheKey = `alt:mal-chars:${normTitle(seriesTitle)}`;
  const hit = cacheGet<MalCharacterCandidate[]>(cacheKey);
  if (hit) return hit;
  if (Date.now() < malUnavailableUntil) return [];

  const titles = [seriesTitle, ...synonyms]
    .filter((t) => t?.trim().length >= 3)
    .slice(0, 3);
  let results: MalCharacterCandidate[] = [];
  let hadHostFailure = false;
  for (const title of titles) {
    const searchUrl = `${MAL_BASE}/manga.php?q=${encodeURIComponent(title)}&cat=manga`;
    const search = await fetchText(searchUrl);
    if (!search.ok) {
      if (isHostFailure(search.status)) {
        malUnavailableUntil = Date.now() + ALT_HOST_FAILURE_COOLDOWN_MS;
        hadHostFailure = true;
        break;
      }
      continue;
    }
    const picked = pickMalMangaSearchResult(
      parseMalMangaSearchResults(search.text),
      titles,
    );
    if (!picked) continue;
    const charsUrl = `${MAL_BASE}/manga/${picked.id}/${picked.slug}/characters`;
    const page = await fetchText(charsUrl);
    if (!page.ok) {
      if (isHostFailure(page.status)) {
        malUnavailableUntil = Date.now() + ALT_HOST_FAILURE_COOLDOWN_MS;
        hadHostFailure = true;
        break;
      }
      continue;
    }
    results = parseMalCharacterRoster(page.text, maxResults);
    if (results.length > 0) break;
  }
  if (!hadHostFailure) cacheSet(cacheKey, results, ALT_CACHE_TTL);
  return results;
}

// ---------------------------------------------------------------------------
// Shikimori (per-character portrait lookup, roster-only)
// ---------------------------------------------------------------------------

export interface ShikimoriCharacterCandidate {
  id: string;
  name: string;
  russian: string;
  imageUrl: string;
}

export interface ShikimoriRelation {
  name?: unknown;
  russian?: unknown;
}

export interface ShikimoriCharacterImage {
  imageUrl: string;
  externalId: string;
  name: string;
}

function normalizeShikimoriImageUrl(raw: unknown): string {
  if (typeof raw !== "string" || !raw.trim()) return "";
  const value = raw.trim();
  if (value.includes("/assets/globals/") || /missing_(original|preview|x96|x48)/i.test(value)) {
    return "";
  }
  if (/^https?:\/\//i.test(value)) return value;
  return `${SHIKIMORI_BASE}${value.startsWith("/") ? "" : "/"}${value}`;
}

/** Pure parser for GET /api/characters/search payloads. */
export function parseShikimoriCharacters(json: unknown): ShikimoriCharacterCandidate[] {
  if (!Array.isArray(json)) return [];
  const out: ShikimoriCharacterCandidate[] = [];
  for (const item of json) {
    if (!item || typeof item !== "object") continue;
    const c = item as {
      id?: unknown;
      name?: unknown;
      russian?: unknown;
      image?: { original?: unknown };
    };
    const name = typeof c.name === "string" ? c.name.trim() : "";
    const imageUrl = normalizeShikimoriImageUrl(c.image?.original);
    if (!name || !imageUrl || isPlaceholderName(name)) continue;
    if (typeof c.id !== "number" && typeof c.id !== "string") continue;
    out.push({
      id: String(c.id),
      name,
      russian: typeof c.russian === "string" ? c.russian.trim() : "",
      imageUrl,
    });
  }
  return out;
}

/** Exact-tier exact/alias/token-set match against a Shikimori search response. */
export function matchShikimoriCharacters(
  candidates: ShikimoriCharacterCandidate[],
  characterForms: string[],
): ShikimoriCharacterCandidate[] {
  const forms = characterForms.map((form) => form.trim()).filter(Boolean);
  if (forms.length === 0) return [];
  const matched: ShikimoriCharacterCandidate[] = [];
  for (const candidate of candidates) {
    const pool = [
      {
        id: candidate.id,
        name: candidate.name,
        aliases: candidate.russian ? [candidate.russian] : [],
      },
    ];
    if (forms.some((form) => resolveCharacterName(form, pool) !== null)) {
      matched.push(candidate);
    }
  }
  return matched;
}

/** True when a Shikimori character's manga/anime relations include the series. */
export function shikimoriRelationsMatchSeries(
  relations: ShikimoriRelation[],
  seriesTitles: string[],
): boolean {
  const forms = seriesTitles.map((title) => normTitle(title)).filter(Boolean);
  if (forms.length === 0) return false;
  return relations.some((relation) => {
    if (!relation || typeof relation !== "object") return false;
    return [relation.name, relation.russian]
      .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
      .some((relationName) => {
        if (isNonLatin(relationName)) {
          return seriesTitles.some(
            (title) => title.trim().toLowerCase() === relationName.trim().toLowerCase(),
          );
        }
        const normalized = normTitle(relationName);
        return (
          Boolean(normalized) &&
          forms.some((form) => form === normalized || isStrongTitleMatch(form, normalized))
        );
      });
  });
}

async function fetchShikimoriJson(path: string): Promise<unknown | null> {
  await paceShikimori();
  return fetchJson(`${SHIKIMORI_BASE}${path}`, 9000, REQUEST_HEADERS);
}

/**
 * Find a portrait for one character by exact name/alias search, then verify
 * the series relation when the API knows it. Ambiguous duplicates are rejected.
 */
export async function fetchShikimoriCharacterImage(
  characterName: string,
  aliases: string[] = [],
  seriesTitles: string[] = [],
): Promise<ShikimoriCharacterImage | null> {
  const allForms = [characterName, ...aliases]
    .map((form) => form.trim())
    .filter((form, index, arr) => form.length >= 2 && arr.indexOf(form) === index);
  const queries = allForms.slice(0, 2);
  if (queries.length === 0) return null;

  const cacheKey = `alt:shikimori-img:${normTitle(seriesTitles[0] ?? "")}:${queries[0].toLowerCase()}`;
  const cachedHit = cacheGet<ShikimoriCharacterImage>(cacheKey);
  if (cachedHit) return cachedHit;
  if (Date.now() < shikimoriUnavailableUntil) return null;

  for (const query of queries) {
    const json = await fetchShikimoriJson(
      `/api/characters/search?search=${encodeURIComponent(query)}&limit=5`,
    );
    if (json === null) {
      shikimoriUnavailableUntil = Date.now() + ALT_HOST_FAILURE_COOLDOWN_MS;
      return null;
    }
    const matched = matchShikimoriCharacters(parseShikimoriCharacters(json), allForms);
    if (matched.length === 0) continue;

    const checked: Array<{
      candidate: ShikimoriCharacterCandidate;
      relationMatch: boolean;
      relations: ShikimoriRelation[];
    }> = [];
    for (const candidate of matched.slice(0, 5)) {
      const detailJson = await fetchShikimoriJson(`/api/characters/${candidate.id}`);
      if (detailJson === null) {
        shikimoriUnavailableUntil = Date.now() + ALT_HOST_FAILURE_COOLDOWN_MS;
        return null;
      }
      const detail = detailJson as {
        mangas?: ShikimoriRelation[];
        animes?: ShikimoriRelation[];
      };
      const relations = [
        ...(Array.isArray(detail.mangas) ? detail.mangas : []),
        ...(Array.isArray(detail.animes) ? detail.animes : []),
      ];
      checked.push({
        candidate,
        relations,
        relationMatch: shikimoriRelationsMatchSeries(relations, seriesTitles),
      });
    }

    let chosen: ShikimoriCharacterCandidate | null = null;
    if (checked.length === 1) {
      const only = checked[0];
      // Known relations must include this series; empty relation data is allowed
      // (several valid Shikimori entries lack linked works).
      if (only.relations.length === 0 || only.relationMatch) chosen = only.candidate;
    } else {
      const bySeries = checked.filter((entry) => entry.relationMatch);
      if (bySeries.length === 1) chosen = bySeries[0].candidate;
    }
    if (chosen) {
      const result = {
        imageUrl: chosen.imageUrl,
        externalId: chosen.id,
        name: chosen.name,
      };
      cacheSet(cacheKey, result, ALT_CACHE_TTL);
      return result;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// MyAnimeList JSON mirrors: Tenrai (Jikan-compatible) + jikan-edge
// ---------------------------------------------------------------------------

export interface MangaApiSearchResult {
  id: string;
  titles: string[];
}

export function parseTenraiMangaSearch(json: unknown): MangaApiSearchResult[] {
  const data = (json as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) return [];
  const out: MangaApiSearchResult[] = [];
  for (const item of data) {
    if (!item || typeof item !== "object") continue;
    const m = item as {
      mal_id?: unknown;
      title?: unknown;
      title_english?: unknown;
      title_synonyms?: unknown;
      titles?: unknown;
    };
    if (typeof m.mal_id !== "number" && typeof m.mal_id !== "string") continue;
    const extraTitles: string[] = [];
    if (Array.isArray(m.title_synonyms)) {
      for (const synonym of m.title_synonyms) {
        if (typeof synonym === "string") extraTitles.push(synonym);
      }
    }
    if (Array.isArray(m.titles)) {
      for (const entry of m.titles) {
        if (entry && typeof entry === "object") {
          const title = (entry as { title?: unknown }).title;
          if (typeof title === "string") extraTitles.push(title);
        }
      }
    }
    const titles = [m.title, m.title_english, ...extraTitles]
      .filter((t): t is string => typeof t === "string" && t.trim().length > 0)
      .map((t) => t.trim());
    if (titles.length === 0) continue;
    out.push({ id: String(m.mal_id), titles: [...new Set(titles)] });
  }
  return out;
}

export function parseJikanEdgeMangaSearch(json: unknown): MangaApiSearchResult[] {
  const data = (json as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) return [];
  const out: MangaApiSearchResult[] = [];
  for (const item of data) {
    if (!item || typeof item !== "object") continue;
    const m = item as { malId?: unknown; title?: unknown; titleEnglish?: unknown };
    if (typeof m.malId !== "number" && typeof m.malId !== "string") continue;
    const titles = [m.title, m.titleEnglish]
      .filter((t): t is string => typeof t === "string" && t.trim().length > 0)
      .map((t) => t.trim());
    if (titles.length === 0) continue;
    out.push({ id: String(m.malId), titles: [...new Set(titles)] });
  }
  return out;
}

export function pickMangaApiSearchResult(
  results: MangaApiSearchResult[],
  titles: string[],
): MangaApiSearchResult | null {
  const forms = titles.map((t) => t?.trim()).filter((t): t is string => Boolean(t));
  if (forms.length === 0) return null;
  const exact = results.find((result) =>
    result.titles.some((name) => forms.some((form) => normTitle(form) === normTitle(name))),
  );
  if (exact) return exact;
  return (
    results.find((result) =>
      result.titles.some((name) =>
        forms.some((form) => isStrongTitleMatch(form, name)),
      ),
    ) ?? null
  );
}

function buildMangaApiCharacter(
  rawName: unknown,
  rawImage: unknown,
  rawId: unknown,
): MalCharacterCandidate | null {
  if (typeof rawName !== "string" || typeof rawImage !== "string") return null;
  const cleanName = rawName.trim();
  const imageUrl = rawImage.trim();
  if (!cleanName || isPlaceholderName(cleanName)) return null;
  if (!/^https?:\/\//i.test(imageUrl)) return null;
  if (/questionmark|default|placeholder/i.test(imageUrl)) return null;
  const { name, aliases } = splitMalCharacterName(cleanName);
  return {
    name,
    aliases,
    imageUrl,
    externalId: rawId === undefined || rawId === null ? "" : String(rawId),
  };
}

export function parseTenraiCharacters(
  json: unknown,
  maxResults = 300,
): MalCharacterCandidate[] {
  const data = (json as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) return [];
  const out: MalCharacterCandidate[] = [];
  const seen = new Set<string>();
  for (const item of data) {
    if (out.length >= maxResults) break;
    if (!item || typeof item !== "object") continue;
    const entry = item as {
      character?: {
        mal_id?: unknown;
        name?: unknown;
        images?: { webp?: { image_url?: unknown }; jpg?: { image_url?: unknown } };
      };
    };
    const character = entry.character;
    if (!character) continue;
    const image =
      character.images?.webp?.image_url ?? character.images?.jpg?.image_url ?? "";
    const candidate = buildMangaApiCharacter(character.name, image, character.mal_id);
    if (!candidate) continue;
    const key = candidate.name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(candidate);
  }
  return out;
}

export function parseJikanEdgeCharacters(
  json: unknown,
  maxResults = 300,
): MalCharacterCandidate[] {
  const data = (json as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) return [];
  const out: MalCharacterCandidate[] = [];
  const seen = new Set<string>();
  for (const item of data) {
    if (out.length >= maxResults) break;
    if (!item || typeof item !== "object") continue;
    const entry = item as { malId?: unknown; name?: unknown; imageUrl?: unknown };
    const candidate = buildMangaApiCharacter(entry.name, entry.imageUrl, entry.malId);
    if (!candidate) continue;
    const key = candidate.name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(candidate);
  }
  return out;
}

async function fetchTenraiCharacterRoster(
  seriesTitle: string,
  synonyms: string[] = [],
  maxResults = 300,
): Promise<MalCharacterCandidate[]> {
  const cacheKey = `alt:tenrai-chars:${normTitle(seriesTitle)}`;
  const hit = cacheGet<MalCharacterCandidate[]>(cacheKey);
  if (hit) return hit;
  if (Date.now() < tenraiUnavailableUntil) return [];
  const titles = [seriesTitle, ...synonyms]
    .filter((t) => t?.trim().length >= 3)
    .slice(0, 3);
  let results: MalCharacterCandidate[] = [];
  let hadHostFailure = false;
  for (const title of titles) {
    await paceTenrai();
    const searchJson = await fetchJson(
      `${TENRAI_API}/manga?q=${encodeURIComponent(title)}&limit=5`,
      10000,
    );
    if (!searchJson) {
      tenraiUnavailableUntil = Date.now() + ALT_HOST_FAILURE_COOLDOWN_MS;
      hadHostFailure = true;
      break;
    }
    const picked = pickMangaApiSearchResult(parseTenraiMangaSearch(searchJson), titles);
    if (!picked) continue;
    await paceTenrai();
    const charsJson = await fetchJson(
      `${TENRAI_API}/manga/${picked.id}/characters`,
      10000,
    );
    if (!charsJson) {
      tenraiUnavailableUntil = Date.now() + ALT_HOST_FAILURE_COOLDOWN_MS;
      hadHostFailure = true;
      break;
    }
    results = parseTenraiCharacters(charsJson, maxResults);
    if (results.length > 0) break;
  }
  if (!hadHostFailure) cacheSet(cacheKey, results, ALT_CACHE_TTL);
  return results;
}

async function fetchJikanEdgeCharacterRoster(
  seriesTitle: string,
  synonyms: string[] = [],
  maxResults = 300,
): Promise<MalCharacterCandidate[]> {
  const cacheKey = `alt:jikan-edge-chars:${normTitle(seriesTitle)}`;
  const hit = cacheGet<MalCharacterCandidate[]>(cacheKey);
  if (hit) return hit;
  if (Date.now() < jikanEdgeUnavailableUntil) return [];
  const titles = [seriesTitle, ...synonyms]
    .filter((t) => t?.trim().length >= 3)
    .slice(0, 3);
  let results: MalCharacterCandidate[] = [];
  let hadHostFailure = false;
  for (const title of titles) {
    await paceJikanEdge();
    const searchJson = await fetchJson(
      `${JIKAN_EDGE_API}/manga?q=${encodeURIComponent(title)}&limit=5`,
      10000,
    );
    if (!searchJson) {
      jikanEdgeUnavailableUntil = Date.now() + ALT_HOST_FAILURE_COOLDOWN_MS;
      hadHostFailure = true;
      break;
    }
    const picked = pickMangaApiSearchResult(
      parseJikanEdgeMangaSearch(searchJson),
      titles,
    );
    if (!picked) continue;
    await paceJikanEdge();
    const charsJson = await fetchJson(
      `${JIKAN_EDGE_API}/manga/${picked.id}/characters`,
      10000,
    );
    if (!charsJson) {
      jikanEdgeUnavailableUntil = Date.now() + ALT_HOST_FAILURE_COOLDOWN_MS;
      hadHostFailure = true;
      break;
    }
    results = parseJikanEdgeCharacters(charsJson, maxResults);
    if (results.length > 0) break;
  }
  if (!hadHostFailure) cacheSet(cacheKey, results, ALT_CACHE_TTL);
  return results;
}

/**
 * List the characters a fallback source knows about for a series, so the catalog
 * can be populated even when no Fandom wiki exists.
 */
export async function fetchAltCharacterRoster(
  seriesTitle: string,
  synonyms: string[] = [],
  expectedType: "MANGA" | "MANHWA" | "UNKNOWN" = "UNKNOWN",
  maxResults = 60,
  opts: { sources?: AltSourceName[]; mediaCharCount?: number } = {},
): Promise<Array<{ name: string; aliases: string[]; imageUrl: string; source: AltSourceName }>> {
  const roster: Array<{ name: string; aliases: string[]; imageUrl: string; source: AltSourceName }> = [];
  const seen = new Set<string>();

  const push = (
    name: string,
    aliases: string[],
    imageUrl: string,
    source: AltSourceName,
  ) => {
    const key = normTitle(name);
    if (!key) return;
    if (seen.has(key)) {
      const existing = roster.find((character) => normTitle(character.name) === key);
      if (existing) {
        if (!existing.imageUrl && imageUrl) existing.imageUrl = imageUrl;
        existing.aliases = [...new Set([...existing.aliases, ...aliases])];
      }
      return;
    }
    seen.add(key);
    roster.push({ name, aliases, imageUrl, source });
  };

  // Wikipedia list articles give names but no portraits.
  try {
    const page = await findWikipediaCharacterPage(seriesTitle, synonyms);
    if (page) {
      for (const name of extractWikipediaCharacterNames(page.wikitext)) {
        push(name, [], "", "wikipedia");
        if (roster.length >= maxResults) break;
      }
    }
  } catch {
    // Continue to Kitsu.
  }

  // Kitsu adds portraits and alternate names.
  try {
    const media = await findKitsuMedia(seriesTitle, synonyms, expectedType);
    if (media) {
      const chars = await fetchKitsuCharacters(media.id, maxResults);
      for (const c of chars) {
        const candidates = roster.map((character, index) => ({ ...character, id: String(index) }));
        const matchedId = resolveCharacterName(c.name, candidates);
        if (matchedId !== null) {
          const existing = roster[Number(matchedId)];
          if (!existing.imageUrl) {
            existing.imageUrl = c.imageUrl;
            existing.source = "kitsu";
          }
          existing.aliases = [...new Set([...existing.aliases, ...c.aliases, c.name])].filter((name) => name !== existing.name);
        } else if (roster.length < maxResults) {
          push(c.name, c.aliases, c.imageUrl, "kitsu");
        }
      }
    }
  } catch {
    // Return whatever we have.
  }

  // MyAnimeList: opt-in HTML roster (search + characters page). Fill-only,
  // exact title pick, never used for lore/chapter data.
  if (opts.sources?.includes("mal") || process.env.MAL_ROSTER === "1") {
    try {
      const malChars = await fetchMalCharacterRoster(seriesTitle, synonyms, maxResults);
      for (const c of malChars) {
        const candidates = roster.map((character, index) => ({ ...character, id: String(index) }));
        const matchedId = resolveCharacterName(c.name, candidates);
        if (matchedId !== null) {
          const existing = roster[Number(matchedId)];
          if (!existing.imageUrl) {
            existing.imageUrl = c.imageUrl;
            existing.source = "mal";
          }
          existing.aliases = [...new Set([...existing.aliases, ...c.aliases])].filter(
            (name) => name !== existing.name,
          );
        } else if (roster.length < maxResults) {
          push(c.name, c.aliases, c.imageUrl, "mal");
        }
      }
    } catch {
      // Return whatever we have.
    }
  }

  // MyAnimeList JSON mirrors (Tenrai Jikan-compatible v1, then jikan-edge).
  // They serve the same MAL roster/images as the direct HTML provider, so use
  // them only when MAL HTML was requested/failed (or isn't in the source list).
  // Opt-in via sources.
  const malApisRequested = opts.sources?.some(
    (source) => source === "tenrai" || source === "jikan-edge" || source === "jikan",
  );
  const malHtmlSucceeded = roster.some(
    (character) => character.source === "mal" && Boolean(character.imageUrl),
  );
  if (malApisRequested && !malHtmlSucceeded) {
    try {
      const requested = opts.sources ?? [];
      const allowTenrai = requested.includes("tenrai") || requested.includes("jikan");
      const allowJikanEdge = requested.includes("jikan-edge") || requested.includes("jikan");
      let apiChars: MalCharacterCandidate[] = [];
      let apiSource: "tenrai" | "jikan-edge" | null = null;
      if (allowTenrai) {
        apiChars = await fetchTenraiCharacterRoster(seriesTitle, synonyms, maxResults);
        if (apiChars.length > 0) apiSource = "tenrai";
      }
      if (apiChars.length === 0 && allowJikanEdge) {
        apiChars = await fetchJikanEdgeCharacterRoster(seriesTitle, synonyms, maxResults);
        if (apiChars.length > 0) apiSource = "jikan-edge";
      }
      if (apiSource) {
        for (const c of apiChars) {
          const candidates = roster.map((character, index) => ({
            ...character,
            id: String(index),
          }));
          const matchedId = resolveCharacterName(c.name, candidates);
          if (matchedId !== null) {
            const existing = roster[Number(matchedId)];
            if (!existing.imageUrl) {
              existing.imageUrl = c.imageUrl;
              existing.source = apiSource;
            }
            existing.aliases = [...new Set([...existing.aliases, ...c.aliases])].filter(
              (name) => name !== existing.name,
            );
          } else if (roster.length < maxResults) {
            push(c.name, c.aliases, c.imageUrl, apiSource);
          }
        }
      }
    } catch {
      // Return whatever we have.
    }
  }

  // Bangumi: opt-in only (native-script names; roster/image fill, never lore
  // or chapter fields). Enabled via opts.sources or BANGUMI_ROSTER=1.
  // Unmatched Bangumi names may only become NEW characters when the caller
  // reports a media with 0 characters (opts.mediaCharCount === 0); without a
  // count, fall back to "no other source produced a roster yet". Otherwise a
  // native-script name (モンキー・D・ルフィ) cannot match the English roster
  // and would duplicate every character. Matched portraits still merge.
  if (opts.sources?.includes("bangumi") || process.env.BANGUMI_ROSTER === "1") {
    try {
      const allowNew = opts.mediaCharCount !== undefined ? opts.mediaCharCount === 0 : roster.length === 0;
      const bangumiChars = await fetchBangumiCharacterRoster(seriesTitle, synonyms, maxResults);
      for (const c of bangumiChars) {
        const candidates = roster.map((character, index) => ({ ...character, id: String(index) }));
        const matchedId = resolveCharacterName(c.name, candidates);
        if (matchedId !== null) {
          const existing = roster[Number(matchedId)];
          if (!existing.imageUrl) {
            existing.imageUrl = c.imageUrl;
            existing.source = "bangumi";
          }
        } else if (allowNew && roster.length < maxResults) {
          push(c.name, [], c.imageUrl, "bangumi");
        }
      }
    } catch {
      // Return whatever we have.
    }
  }

  return roster;
}
