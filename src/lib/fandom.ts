/**
 * Fandom MediaWiki API client.
 * PRD 4.C step 2: fetch raw wikitext for a character page.
 */

const FANDOM_API_PATH = "/api.php";

import { cacheGet, cacheSet } from "./api-cache";
import fs from "node:fs";
import path from "node:path";

const FANDOM_CACHE_TTL = 12 * 60 * 60 * 1000; // 12 hours

const FANDOM_API_HEADERS = {
  "User-Agent": "SpoilerFreeMap/1.0",
  Accept: "application/json",
} as const;

const HUB_ROSTER_DEFAULT_COOLDOWN_MS = 60_000;
let hubRosterCooldownUntil = 0;

/** Transient Fandom failure (429/5xx/network) that callers should retry later. */
export class FandomTransientError extends Error {
  status?: number;
  retryAfterMs?: number;

  constructor(
    message: string,
    opts: { status?: number; retryAfterMs?: number; cause?: unknown } = {},
  ) {
    super(message);
    this.name = "FandomTransientError";
    this.status = opts.status;
    this.retryAfterMs = opts.retryAfterMs;
    if (opts.cause !== undefined) {
      (this as Error & { cause?: unknown }).cause = opts.cause;
    }
  }
}

function parseRetryAfterMs(header: string | null): number | null {
  if (!header) return null;
  const trimmed = header.trim();
  if (!trimmed) return null;
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1000);
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) return Math.max(0, dateMs - Date.now());
  return null;
}

function recordHubRosterRateLimit(res: Response): number {
  const retryAfterMs = parseRetryAfterMs(res.headers?.get("retry-after") ?? null);
  const waitMs = retryAfterMs ?? HUB_ROSTER_DEFAULT_COOLDOWN_MS;
  hubRosterCooldownUntil = Math.max(hubRosterCooldownUntil, Date.now() + waitMs);
  return waitMs;
}

/** Test hook: clear the process-local 429 cooldown without waiting 60s. */
export function resetFandomTransientCooldownForTests(): void {
  hubRosterCooldownUntil = 0;
}

function assertHubRosterCooldown(): void {
  const remaining = hubRosterCooldownUntil - Date.now();
  if (remaining > 0) {
    throw new FandomTransientError(
      `Fandom hub roster cooling down (HTTP 429); retry after ${Math.ceil(remaining / 1000)}s`,
      { status: 429, retryAfterMs: remaining },
    );
  }
}

function transientHubRosterError(res: Response, context: string): FandomTransientError | null {
  if (res.status === 429) {
    const retryAfterMs = recordHubRosterRateLimit(res);
    return new FandomTransientError(
      `Fandom hub roster rate limited (HTTP 429) for ${context}; retry after ${Math.ceil(retryAfterMs / 1000)}s`,
      { status: 429, retryAfterMs },
    );
  }
  if (res.status >= 500) {
    return new FandomTransientError(
      `Fandom hub roster upstream error (HTTP ${res.status}) for ${context}`,
      { status: res.status },
    );
  }
  return null;
}

/**
 * Parse wiki target that may be either a standalone subdomain ("solo-leveling"),
 * a multi-series hub target ("webtoon#PIGPEN", "vsbattles#God_of_Blackfield"),
 * or a full MediaWiki host ("wiki.example.org#Page") — plan Fase 7. A trailing
 * ".fandom.com" is stripped so stored wikiHost values keep subdomain semantics;
 * any other dotted host is returned whole in `subdomain` and apiUrl() routes
 * it through apiUrlForHost.
 */
export function parseWikiTarget(target: string): { subdomain: string; pageTitle?: string } {
  if (!target) return { subdomain: "" };
  const [subdomain, ...rest] = target.split("#");
  const pageTitleRaw = rest.length > 0 ? rest.join("#").trim() : undefined;
  // Repair legacy broken hub form "sub#Page.fandom.com" (pageTitle polluted
  // with the host suffix): strip a trailing ".fandom.com" from the page too.
  const pageTitle = pageTitleRaw?.toLowerCase().endsWith(".fandom.com")
    ? pageTitleRaw.slice(0, pageTitleRaw.length - ".fandom.com".length)
    : pageTitleRaw;
  const raw = (subdomain || "").trim();
  const FANDOM_SUFFIX = ".fandom.com";
  const clean = raw.toLowerCase().endsWith(FANDOM_SUFFIX)
    ? raw.slice(0, raw.length - FANDOM_SUFFIX.length)
    : raw;
  return {
    subdomain: clean,
    pageTitle: pageTitle || undefined,
  };
}

/**
 * Validate a wiki target (`subdomain`, `host`, optionally `#Page_Title`) so it
 * can never inject arbitrary hostnames, ports, paths, or credentials into the
 * wiki API URL.
 */
export function isValidWikiTarget(target: string): boolean {
  const { subdomain } = parseWikiTarget(target);
  return /^[a-z0-9-]+$/i.test(subdomain) || /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(subdomain);
}

/**
 * Build Fandom wiki API URL for a given wiki subdomain or target.
 * Strips any `#pageTitle` so it queries the base endpoint,
 * e.g., "solo-leveling" → "https://solo-leveling.fandom.com/api.php"
 *       "webtoon#PIGPEN" → "https://webtoon.fandom.com/api.php"
 */
/**
 * MediaWiki API URL for an arbitrary host (Fandom subdomains today;
 * Miraheze/wiki.gg/independent wikis via plan Fase 5). Host is validated to
 * a conservative hostname charset so it can never inject ports/paths.
 */
export function apiUrlForHost(host: string): string {
  // Stored wikiHost may carry a hub fragment ("sub.fandom.com#Page"); the API
  // endpoint is always the bare host.
  const clean = (host || "").trim().toLowerCase().split("#")[0];
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(clean)) {
    throw new Error(`Invalid wiki host: "${host}"`);
  }
  // ponytail: Wikipedia serves its API under /w/api.php, Fandom/Miraheze at
  // the root. Add a per-host path map here if another generic wiki needs it.
  const apiPath = /(^|\.)wikipedia\.org$/.test(clean) ? "/w/api.php" : FANDOM_API_PATH;
  return `https://${clean}${apiPath}`;
}

export function apiUrl(wikiSubdomain: string): string {
  const { subdomain } = parseWikiTarget(wikiSubdomain);
  // Generic MediaWiki host (Fase 7): dotted value that survived the
  // .fandom.com strip in parseWikiTarget is a full hostname.
  if (subdomain.includes(".")) return apiUrlForHost(subdomain);
  if (!/^[a-z0-9-]+$/i.test(subdomain)) {
    throw new Error(`Invalid Fandom wiki subdomain: "${subdomain}"`);
  }
  return apiUrlForHost(`${subdomain}.fandom.com`);
}

/**
 * Canonical stored wikiHost for a resolved wiki target: bare host first,
 * hub page after `#` — e.g. "koreanwebtoons#Solo_Leveling" →
 * "koreanwebtoons.fandom.com#Solo_Leveling". The `#Page` suffix is kept so
 * audits can tell hub from dedicated without the cache file; apiUrl() and
 * apiUrlForHost() strip it when querying. (Followup A2: the old code stored
 * `${target}.fandom.com`, producing the invalid "sub#Page.fandom.com".)
 */
export function formatWikiHost(target: string): string {
  const { subdomain, pageTitle } = parseWikiTarget(target);
  if (!subdomain) return "";
  const host = subdomain.includes(".") ? subdomain : `${subdomain}.fandom.com`;
  return pageTitle ? `${host}#${pageTitle}` : host;
}

/**
 * Inverse of formatWikiHost for reusing persisted media.wikiHost: turn a
 * stored host ("koreanwebtoons.fandom.com#GOSU") back into the resolver/config
 * target form ("koreanwebtoons#GOSU"). Invalid/empty input yields "".
 */
export function wikiHostToTarget(wikiHost: string | null | undefined): string {
  const host = (wikiHost || "").trim();
  if (!host || !isValidWikiTarget(host)) return "";
  const { subdomain, pageTitle } = parseWikiTarget(host);
  return pageTitle ? `${subdomain}#${pageTitle}` : subdomain;
}

/** Path to persistent wiki subdomain cache file. */
const WIKI_CACHE_FILE = path.resolve(process.cwd(), ".wiki-subdomain-cache.json");

/**
 * Negative cache entries expire so a transient Fandom failure or an earlier
 * resolver bug cannot pin a series to "no wiki" forever. Legacy `null` values
 * on disk are ignored (treated as misses) for the same reason.
 */
const WIKI_NEGATIVE_TTL_MS = 24 * 60 * 60 * 1000;
type WikiCacheEntry = string | { miss: true; until: number };

/** Load persistent cache from disk into memory map. */
function loadPersistentWikiCache(): Map<string, WikiCacheEntry> {
  const map = new Map<string, WikiCacheEntry>();
  const now = Date.now();
  try {
    const raw = fs.readFileSync(WIKI_CACHE_FILE, "utf8");
    const obj = JSON.parse(raw);
    if (obj && typeof obj === "object") {
      for (const [k, v] of Object.entries(obj)) {
        if (typeof v === "string" && v) {
          map.set(k, v);
        } else if (v && typeof v === "object") {
          const entry = v as { miss?: unknown; until?: unknown };
          if (entry.miss === true && typeof entry.until === "number" && entry.until > now) {
            map.set(k, { miss: true, until: entry.until });
          }
        }
        // v === null: legacy permanent miss — drop it so resolution retries.
      }
    }
  } catch {
    // File doesn't exist or invalid — start fresh.
  }
  return map;
}

/** Persist memory cache to disk (async, fire-and-forget). */
function persistWikiCache(map: Map<string, WikiCacheEntry>): void {
  try {
    const now = Date.now();
    const obj: Record<string, WikiCacheEntry> = {};
    for (const [k, v] of map) {
      if (typeof v !== "string" && v.until <= now) continue;
      obj[k] = v;
    }
    fs.writeFileSync(WIKI_CACHE_FILE, JSON.stringify(obj, null, 2));
  } catch (e) {
    console.warn("[wiki-cache] Failed to persist:", e);
  }
}

// Cache discovered Fandom subdomains to avoid repeated network checks
// Populated from persistent file at module load.
const wikiSubdomainCache = loadPersistentWikiCache();

// Curated mappings for unconventional fandom subdomains that cannot be deduced from standard rules
const KNOWN_WIKI_SUBDOMAINS: Record<string, string> = {
  "the frozen player returns": "rfp",
  "return of the frozen player": "rfp",
  "i killed the main player": "i-killed-the-player-of-the-academy",
  "i killed an academy player": "i-killed-the-player-of-the-academy",
  "i killed the player of the academy": "i-killed-the-player-of-the-academy",
  "the beginning after the end": "tbate",
  "omniscient readers viewpoint": "orv",
  "fff-class trashero": "fffclass-trashero",
  "fff class trashero": "fffclass-trashero",
  "fffclass trashero": "fffclass-trashero",
  "the perks of being an s-class heroine": "the-perks-of-being-an-sclass-heroine",
  "the perks of being an s class heroine": "the-perks-of-being-an-sclass-heroine",
  "the perks of being an sclass heroine": "the-perks-of-being-an-sclass-heroine",
  "a transmigrators privilege": "the-perks-of-being-an-sclass-heroine",
  "father unrivaled": "peerless-dad",
  "peerless dad": "peerless-dad",
  "the tutorial is too tough": "the-tutorial-is-too-hard",
  "the tutorial is too hard": "the-tutorial-is-too-hard",
  "descent of the demon master": "the-descent-of-the-demonic-master",
  "the descent of the demonic master": "the-descent-of-the-demonic-master",
  "pigpen": "webtoon#PIGPEN",
  "god of blackfield": "vsbattles#God_of_Blackfield",
  "legend of an asura the poison dragon": "asurascans#Legend_of_Asura_–_The_Venom_Dragon",
  "legend of asura the venom dragon": "asurascans#Legend_of_Asura_–_The_Venom_Dragon",
  // ── Manga overrides (verified dedicated wikis or confirmed null) ──
  "assassination classroom": "ansatsu-kyoushitsu",
  "the 100 girlfriends who really really really really really love you": "100kanojo",
  "100 girlfriends": "100kanojo",
  "yamada kun and the seven witches": "yamada-kun",
  "a stepmother s m rchen": "the-fantasie-of-a-stepmother",
  "eotteon gyemonimui marchen": "the-fantasie-of-a-stepmother",
};

/**
 * Queries collective fandom hubs like koreanwebtoons.fandom.com to discover
 * dedicated wiki subdomains via |wiki=subdomain or [[w:c:subdomain:...]] tags.
 */
async function findWikiFromHub(seriesTitle: string, synonyms: string[] = []): Promise<string | null> {
  const titles = [seriesTitle, ...synonyms]
    .filter((t): t is string => Boolean(t && typeof t === "string"))
    .filter((t) => !/^[\p{Script=Han}\p{Script=Hangul}\p{Script=Katakana}\p{Script=Hiragana}\p{Script=Thai}]/u.test(t));

  // Fetch all candidate wikitexts concurrently, then evaluate in title order
  // so the highest-priority (series title) match still wins.
  const results = await Promise.allSettled(
    titles.map(async (t) => {
      const pageName = t.trim().replace(/\s+/g, "_");
      return fetchWikitext("koreanwebtoons", pageName);
    })
  );

  for (const r of results) {
    if (r.status !== "fulfilled" || !r.value) continue;
    const wt = r.value;
    const wikiMatch = wt.match(/\|wiki\s*=\s*([a-zA-Z0-9-]+)/i);
    if (wikiMatch?.[1] && wikiMatch[1].trim().length > 1) {
      return wikiMatch[1].trim().toLowerCase();
    }
    const interMatch = wt.match(/\[\[w:c:([a-zA-Z0-9-]+):/i);
    if (interMatch?.[1] && interMatch[1].trim().length > 1) {
      return interMatch[1].trim().toLowerCase();
    }
  }
  return null;
}

const HUB_WIKIS = ["webtoon", "vsbattles", "asurascans", "koreanwebtoons"] as const;

/**
 * Multi-series wikis: one wiki hosting many unrelated series (plan K1/F2).
 * A bare subdomain here is never a dedicated wiki, however well a series
 * page matches inside it. Named in the scorer comments long before this
 * blocklist existed; classification (audit wikiKind, enrich rank, cast
 * ingest) must treat them as hub-at-best.
 */
export const MULTI_SERIES_WIKIS = ["animax", "isekai", "otome-isekai", "mysingingmonsters", "yuripedia", "imaginriders", "azumanga", "yotsubaand"] as const;

export function isMultiSeriesWiki(target: string): boolean {
  const { subdomain } = parseWikiTarget(target || "");
  return (MULTI_SERIES_WIKIS as readonly string[]).includes(subdomain.toLowerCase());
}

/** Hub wikis (webtoon, vsbattles, ...): usable ONLY with a `#Page` target.
 * A bare hub subdomain has no series identity — its Category:Characters mixes
 * every series on the hub (probe 4.1: the 35-char webtoon phantom roster
 * copied across 39 unrelated media). Unlike isMultiSeriesWiki, a hub#Page
 * target is a legitimate, series-scoped roster source. */
export function isHubWiki(target: string): boolean {
  const { subdomain } = parseWikiTarget(target || "");
  return (HUB_WIKIS as readonly string[]).includes(subdomain.toLowerCase());
}

/**
 * Prefix-only candidate (plan K1/F3): the guessed subdomain is just the
 * first 2+ slug tokens of a longer title ("the-genius" for "The Genius
 * Prince's Guide…"), so it is shared by every unrelated title with that
 * opening. Single-token brands ("jojo" for JoJo Part 3) and full slugs are
 * not prefix-only. Such candidates need sitename/content proof in probing.
 */
export function isPrefixOnlyCandidate(seriesTitle: string, cand: string): boolean {
  const slugTokens = seriesTitle
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .split("-")
    .filter(Boolean);
  const { subdomain } = parseWikiTarget(cand || "");
  const candTokens = subdomain.toLowerCase().split("-").filter(Boolean);
  if (candTokens.length < 2 || candTokens.length >= slugTokens.length) return false;
  return candTokens.every((t, i) => slugTokens[i] === t);
}

/** Franchise → parent wiki for K2 fallback (stub wiki → real franchise wiki). */
export const FRANCHISE_PARENT_WIKIS: Record<string, string> = {
  "jojo-no-kimyou-na-bouken-ougon-no-kaze": "jojo",
};

export function franchiseParentFor(target: string): string | null {
  const { subdomain } = parseWikiTarget(target || "");
  return FRANCHISE_PARENT_WIKIS[subdomain.toLowerCase()] ?? null;
}

/**
 * Probes multi-series hub wikis using OpenSearch to find pages for series
 * without dedicated wikis (e.g. webtoon#PIGPEN, vsbattles#God_of_Blackfield).
 */
export async function probeHubWikis(
  seriesTitle: string,
  synonyms: string[] = []
): Promise<string | null> {
  const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const titles = [seriesTitle, ...synonyms].filter(Boolean);

  // Flatten (hub, title) pairs, preserving order so the first (highest-priority)
  // match still wins after parallel evaluation.
  const pairs: Array<{ hub: string; t: string }> = [];
  for (const hub of HUB_WIKIS) {
    for (const t of titles) {
      if (!t || t.length < 3) continue;
      if (/^[\p{Script=Han}\p{Script=Hangul}\p{Script=Katakana}\p{Script=Hiragana}\p{Script=Thai}]/u.test(t)) continue;
      pairs.push({ hub, t });
    }
  }

  /** Probe one (hub,title) pair via OpenSearch. Returns the hub#Page target or null. */
  async function probePair(hub: string, t: string): Promise<string | null> {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 2500);
      const url = `${apiUrl(hub)}?action=opensearch&search=${encodeURIComponent(t)}&limit=5&format=json`;
      const res = await fetch(url, {
        headers: FANDOM_API_HEADERS,
        signal: controller.signal,
      });
      clearTimeout(timeoutId);
      if (!res.ok) return null;

      const [, matches] = (await res.json()) as [string, string[]];
      if (!Array.isArray(matches) || matches.length === 0) return null;

      const normTarget = normalize(t);
      for (const match of matches) {
        const normM = normalize(match);
        const parenContent = match.match(/\(([^)]+)\)$/)?.[1]?.toLowerCase() || "";

        if (hub === "vsbattles") {
          const isVersePage = /\bverse\b/.test(parenContent);
          const isLongExact = normM === normTarget && normTarget.length >= 10 && !parenContent;
          if (!isVersePage && !isLongExact) continue;
        } else {
          const isCharacterPage = parenContent && !/\bverse\b/.test(parenContent) && !parenContent.includes("series");
          if (isCharacterPage) continue;
          if (normTarget.length <= 10 && !t.includes(" ")) continue;
        }

        const isExact = normM === normTarget;
        const isVerseMatch = /\bverse\b/.test(parenContent) &&
          normM.includes(normTarget) &&
          !parenContent;
        const isLongMatch =
          normTarget.length >= 10 &&
          normM.includes(normTarget) &&
          !parenContent &&
          normM.length <= normTarget.length + 15;

        if (isExact || isVerseMatch || isLongMatch) {
          return `${hub}#${match.replace(/\s+/g, "_")}`;
        }
      }
    } catch {
      // continue
    }
    return null;
  }

  // Dispatch in batches of 6, then return the first non-null in original order.
  const BATCH = 6;
  for (let i = 0; i < pairs.length; i += BATCH) {
    const batch = pairs.slice(i, i + BATCH);
    const results = await Promise.allSettled(batch.map(({ hub, t }) => probePair(hub, t)));
    for (const r of results) {
      if (r.status === "fulfilled" && r.value) return r.value;
    }
  }

  return null;
}

/**
 * Resolves static CDN URL for a File:... media title on a Fandom wiki.
 */
export async function resolveWikiFileUrl(
  wikiSubdomain: string,
  fileTitle: string,
  options?: { throwOnTransient?: boolean },
): Promise<string | null> {
  const { subdomain } = parseWikiTarget(wikiSubdomain);
  if (!subdomain || !fileTitle) return null;
  if (options?.throwOnTransient) assertHubRosterCooldown();
  const normalizedFile = fileTitle.startsWith("File:") ? fileTitle : `File:${fileTitle}`;
  try {
    const params = new URLSearchParams({
      action: "query",
      titles: normalizedFile,
      prop: "imageinfo",
      iiprop: "url",
      format: "json",
    });
    const res = await fetch(`${apiUrl(subdomain)}?${params}`, {
      headers: FANDOM_API_HEADERS,
      // No signal here previously: a hung wiki response stalled the caller
      // (and the lore sync's advisory lock) forever.
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) {
      if (options?.throwOnTransient) {
        const transient = transientHubRosterError(res, `file "${fileTitle}"`);
        if (transient) throw transient;
      }
      return null;
    }
    const data = await res.json();
    const firstPage = Object.values(data.query?.pages || {})[0] as
      | { imageinfo?: Array<{ url?: string }> }
      | undefined;
    const url = firstPage?.imageinfo?.[0]?.url;
    return typeof url === "string" ? url : null;
  } catch (e) {
    if (options?.throwOnTransient) {
      if (e instanceof FandomTransientError) throw e;
      throw new FandomTransientError(
        `Fandom hub roster network error fetching file "${fileTitle}": ${e instanceof Error ? e.message : String(e)}`,
        { cause: e },
      );
    }
    return null;
  }
}

/**
 * Verify that a Fandom wiki actually contains content about the given series.
 * Checks whether the wiki has a Category:Characters page or a page matching the series title.
 * This prevents false positives where a wiki subdomain exists but is about an unrelated topic.
 */
/**
 * MediaWiki signals a non-existent page with `missing: ""` — an EMPTY STRING,
 * which is falsy. Naive checks like `!page.missing` therefore treat every
 * missing page as existing. This helper tests for the *presence* of the key.
 */
function isMissingPage(page: unknown): page is undefined {
  if (!page || typeof page !== "object") return true;
  const p = page as { missing?: unknown; invalid?: unknown };
  // `missing` / `invalid` may be "" (empty string), true, or absent entirely.
  if ("missing" in p && p.missing !== undefined) return true;
  if ("invalid" in p && p.invalid !== undefined) return true;
  return false;
}

/**
 * Prove that a candidate wiki actually covers the requested series.
 *
 * `Category:Characters` alone is NOT sufficient — plenty of unrelated wikis have
 * such a category. The wiki must additionally expose either a page named after
 * the series (in any known title form) or a character category whose members
 * include a series-title page.
 */
async function verifyWikiHasSeriesContent(
  subdomain: string,
  seriesTitle: string,
  synonyms: string[] = []
): Promise<boolean> {
  const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const normTitle = normalize(seriesTitle);
  if (!normTitle) return false;

  const headers = FANDOM_API_HEADERS;

  // Subtitle-style titles ("Series: Subtitle", "Series - Subtitle") bury the
  // franchise root under several subtitle words, but a dedicated wiki usually
  // names its series page after the root alone ("Chiikawa", not "Chiikawa:
  // Nanka Chiisakute Kawaii Yatsu"). Add that root as an extra title form so
  // verification can find the page. Only the leading segment is used, so this
  // never invents an unrelated name.
  const rootForm = seriesTitle.split(/\s*[:\u2013\u2014]\s*|\s+-\s+/)[0]?.trim();
  const titleForms = [seriesTitle, rootForm, ...synonyms]
    .filter((t): t is string => Boolean(t && t.trim()) && !isNonLatinTitle(t))
    .slice(0, 5);

  try {
    // 1. Does a page named after the series (or a synonym) exist here?
    //    MediaWiki accepts up to 50 pipe-separated titles per request, so all
    //    title forms can be checked in ONE round trip instead of N sequential
    //    ones (a 3s timeout each was the largest remaining serial cost).
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 3000);
      const pageParams = new URLSearchParams({
        action: "query",
        titles: titleForms.join("|"),
        redirects: "1",
        format: "json",
      });
      const pageRes = await fetch(`${apiUrl(subdomain)}?${pageParams}`, {
        headers,
        signal: controller.signal,
      });
      clearTimeout(timeoutId);
      if (pageRes.ok) {
        const pageJson = await pageRes.json();
        const pageObj = pageJson?.query?.pages || {};
        const pageExists = Object.values(pageObj).some((p) => !isMissingPage(p));
        if (pageExists) return true;
      }
    } catch {
      // Fall through to search.
    }

    // 2. Fall back to a search for the series title inside the wiki. The hit
    //    title must contain the *whole* series title (or a synonym) — a hit
    //    that merely shares one word is a coincidence, not coverage. Run the
    //    two candidate searches concurrently.
    const searchForms = titleForms.slice(0, 2);
    const searchResults = await Promise.allSettled(
      searchForms.map(async (t) => {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 3000);
        const searchParams = new URLSearchParams({
          action: "query",
          list: "search",
          srsearch: t,
          srlimit: "5",
          format: "json",
        });
        const searchRes = await fetch(`${apiUrl(subdomain)}?${searchParams}`, {
          headers,
          signal: controller.signal,
        });
        clearTimeout(timeoutId);
        if (!searchRes.ok) return false;
        const searchJson = await searchRes.json();
        const hits: Array<{ title?: string }> = searchJson?.query?.search || [];
        const targetNorm = normalize(t);
        const distinctiveTokens = titleTokens(t).filter(isDistinctiveAnchor);
        return hits.some((h) => {
          const titleNorm = normalize(h?.title || "");
          if (titleNorm.includes(targetNorm)) return true;
          if (distinctiveTokens.length === 0) return false;
          const hitTokens = titleTokens(h?.title || "");
          return distinctiveTokens.every((tok) =>
            hitTokens.some((ht) => tokensMatch(ht, tok)),
          );
        });
      })
    );
    for (const r of searchResults) {
      if (r.status === "fulfilled" && r.value) return true;
    }
  } catch {
    // If verification fails, assume not relevant.
  }

  return false;
}

// ---------------------------------------------------------------------------
// Cross-wiki discovery via Fandom's official unified-search service.
//
// The legacy `www.fandom.com/api/v1/Search/CrossWiki` endpoint is behind
// Cloudflare and returns a "Just a moment..." challenge to server-side callers.
// `services.fandom.com/unified-search/page-search` is the endpoint the Fandom
// site itself uses and answers plain JSON, so we can discover the *actual*
// dedicated wiki for a series instead of brute-forcing subdomain guesses.
// ---------------------------------------------------------------------------

const FANDOM_UNIFIED_SEARCH = "https://services.fandom.com/unified-search/page-search";

/**
 * Markers that identify aggregator / meta wikis (dubbing databases, crossover
 * fanon, versus-debate wikis, ...). These frequently rank high for a series
 * query but are never that series' own character wiki.
 */
const GENERIC_WIKI_MARKERS = [
  "dubbing", "doblaje", "voice over", "voice-over", "voiceover", "voice actors",
  "fanon", "crossover", "shipping", "lost episode", "creepypasta", "tropedia",
  "trope", "versus", "vs battles", "vsbattles", "character stats", "power listing",
  "powerlisting", "heroes", "villains", "best tv shows", "animanga", "historica",
  "civilization", "wikia database", "fictional", "headcanon", "saimoe", "respect thread",
  "battle wiki", "comic vine", "wiki database", "encyclopedia", "everything",
  // Multi-webtoon aggregators collect many series under one wiki, so their
  // name is never a single series ("Villain to Kill (Webtoons) Wiki"). Without
  // this they beat the real dedicated wiki because every series' distinctive
  // token ("villainess" ~ "villain") appears in their name.
  "webtoons",
];

/**
 * Subdomain suffixes that single-series wikis use when the bare title slug is
 * already taken by a different work. "Bastard" the manhwa lives at
 * "bastard-webtoon" because "bastard" is the 1990s manga.
 */
const DISAMBIG_SUFFIXES = ["-webtoon", "-manhwa", "-manhwa-webtoon", "-manga", "-comic", "-series", "-webcomic", "-novel"];

interface AggregatedWiki {
  subdomain: string;
  sitename: string;
  score: number;
  exactPageTitles: string[];
  hub: string;
  hitCount: number;
  /**
   * True when the wiki's identity was established by a decisive signal (its
   * name or subdomain equals the series title, or equals a known synonym).
   * Those need no further proof. Weak fuzzy matches do.
   */
  decisive: boolean;
}

/**
 * Candidates where an exact title-identity match is still not enough, because
 * the same name exists on several wikis (hub pages, other franchises) and we
 * must pick the one that actually covers *this* series.
 *
 * Priority:
 *   1. A disambiguated dedicated wiki ("bastard-webtoon") — when one exists,
 *      the bare slug ("bastard") almost certainly belongs to a different work
 *      that claimed it first.
 *   2. Any other dedicated wiki whose content actually mentions the series.
 *   3. A hub page named exactly like the series (last resort — hubs are
 *      aggregator wikis and only give a small section's worth of characters).
 */
async function resolveDisambiguatedCandidates(
  ranked: AggregatedWiki[],
  seriesTitle: string,
  synonyms: string[],
): Promise<string | null> {
  const disambiguated = ranked.filter((w) =>
    DISAMBIG_SUFFIXES.some((sfx) => w.subdomain.endsWith(sfx)),
  );
  const otherDedicated = ranked.filter(
    (w) =>
      !(HUB_WIKIS as readonly string[]).includes(w.subdomain) &&
      !DISAMBIG_SUFFIXES.some((sfx) => w.subdomain.endsWith(sfx)),
  );
  const hubs = ranked.filter((w) => (HUB_WIKIS as readonly string[]).includes(w.subdomain));

  if (disambiguated.length === 0 && hubs.length === 0) return null;

  // 1 & 2: verify dedicated wikis, disambiguated ones first.
  const pool = [...disambiguated, ...otherDedicated].slice(0, 4);
  const verified: AggregatedWiki[] = [];
  for (const w of pool) {
    const ok = await verifyWikiHasSeriesContent(w.subdomain, seriesTitle, synonyms);
    if (ok) verified.push(w);
  }

  if (verified.length > 0) {
    // Prefer a verified disambiguated wiki; then strongest identity score;
    // ties go to the more specific (longer) subdomain.
    verified.sort((a, b) => {
      const aD = DISAMBIG_SUFFIXES.some((sfx) => a.subdomain.endsWith(sfx)) ? 1 : 0;
      const bD = DISAMBIG_SUFFIXES.some((sfx) => b.subdomain.endsWith(sfx)) ? 1 : 0;
      if (aD !== bD) return bD - aD;
      return b.score - a.score || b.subdomain.length - a.subdomain.length;
    });
    return verified[0].subdomain;
  }

  // 3: no dedicated wiki proved coverage — fall back to the highest-scoring
  // hub page (admitted only when it carries a page named exactly like the
  // series, which is the coverage proof by construction).
  const bestHub = hubs.sort((a, b) => b.score - a.score)[0];
  if (bestHub) {
    const pageTitle = bestHub.exactPageTitles[0];
    if (pageTitle) return `${bestHub.subdomain}#${pageTitle.replace(/\s+/g, "_")}`;
  }
  return null;
}

/** Normalize a title for comparison: lowercase, ASCII, alphanumeric + spaces. */
function normalizeTitleForMatch(raw: string): string {
  return (raw || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const MATCH_STOPWORDS = new Set([
  "the", "of", "a", "an", "and", "to", "in", "on", "is", "are", "my", "me",
  "i", "at", "with", "for", "from", "wa", "no", "ni", "de", "mo",
]);

/** Meaningful tokens of a title (drops stopwords and very short fragments). */
function titleTokens(raw: string): string[] {
  return normalizeTitleForMatch(raw)
    .split(" ")
    .filter((t) => t.length > 2 && !MATCH_STOPWORDS.has(t));
}

function isNonLatinTitle(raw: string): boolean {
  return /^[\p{Script=Han}\p{Script=Hangul}\p{Script=Katakana}\p{Script=Hiragana}\p{Script=Thai}]/u.test(raw || "");
}

function isGenericAggregatorWiki(sitename: string, subdomain: string): boolean {
  const haystack = `${sitename} ${subdomain.replace(/-/g, " ")}`.toLowerCase();
  return GENERIC_WIKI_MARKERS.some((marker) => haystack.includes(marker));
}

/**
 * Words too generic to identify a series on their own. A wiki whose name only
 * shares one of these with a title (e.g. "Memories Wiki" for "Memories of
 * Emanon") is almost certainly unrelated.
 */
const GENERIC_ANCHOR_WORDS = new Set([
  "memories", "memory", "inside", "outside", "happiness", "happy", "shark",
  "passion", "love", "life", "world", "story", "stories", "tales", "chronicle",
  "chronicles", "legend", "legends", "hero", "heroes", "villain", "villainess",
  "school", "academy", "friends", "adventures", "adventure", "magic", "power",
  "game", "games", "dream", "dreams", "night", "dark", "light", "blood", "death",
  "king", "queen", "prince", "princess", "knight", "sword", "demon", "dragon",
  "angel", "devil", "god", "gods", "monster", "ghost", "spirit", "star", "stars",
  "moon", "sun", "sky", "fire", "water", "earth", "wind", "soul", "heart",
  "time", "days", "day", "three", "one", "two", "first", "last", "new", "old",
  "girl", "girls", "boy", "boys", "man", "men", "woman", "women", "wife",
  "husband", "family", "home", "house", "room", "city", "town", "village",
  "kingdom", "empire", "war", "peace", "revenge", "return", "rise", "fall",
  "beginning", "end", "final", "secret", "silent", "voice", "song", "music",
  "flower", "flowers", "garden", "forest", "sea", "ocean", "island", "mountain",
  "company", "office", "work", "job", "money", "gold", "silver", "iron", "steel",
  "level", "levels", "rank", "class", "skill", "skills", "system", "status",
  "player", "players", "user", "users", "master", "lord", "lady", "sir",
  "chapter", "volume", "series", "manga", "manhwa", "manhua", "anime", "novel",
]);

/**
 * Is this word distinctive enough to identify a series by itself?
 * Requires a reasonable length and rejects common English / genre vocabulary.
 */
function isDistinctiveAnchor(word: string): boolean {
  if (word.length < 4) return false;
  if (GENERIC_ANCHOR_WORDS.has(word)) return false;
  return true;
}

interface FandomSearchHit {
  subdomain: string;
  sitename: string;
  pageTitle: string;
  hub: string;
  /** Fandom vertical for the wiki: "anime", "tv", "games", "books", ... */
  wikiHub: string;
}

/** One unified-search request, memoized for 12h. Never throws. */
async function fandomUnifiedSearch(query: string, limit = 20): Promise<FandomSearchHit[]> {
  const cacheKey = `fandom:usearch:${query.toLowerCase().trim()}`;
  const cached = cacheGet<FandomSearchHit[]>(cacheKey);
  if (cached) return cached;

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 6000);
    const params = new URLSearchParams({
      query: query.trim(),
      lang: "en",
      namespace: "0",
      limit: String(limit),
    });
    const res = await fetch(`${FANDOM_UNIFIED_SEARCH}?${params}`, {
      headers: FANDOM_API_HEADERS,
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
    if (!res.ok) return [];

    const json = await res.json();
    const hits: FandomSearchHit[] = [];
    const seen = new Set<string>();
    for (const r of json?.results ?? []) {
      try {
        const subdomain = new URL(r.url).hostname.replace(/\.fandom\.com$/i, "");
        if (!subdomain) continue;
        const key = `${subdomain}::${r.title || ""}`;
        if (seen.has(key)) continue;
        seen.add(key);
        hits.push({
          subdomain,
          sitename: r.sitename || "",
          pageTitle: r.title || "",
          hub: r.hub || "",
          wikiHub: r.wikiHub || "",
        });
      } catch {
        // Malformed URL — ignore this result.
      }
    }
    cacheSet(cacheKey, hits, FANDOM_CACHE_TTL);
    return hits;
  } catch {
    return [];
  }
}

/**
 * Do two tokens refer to the same name? Exact match, or a shared prefix long
 * enough to be meaningful ("komi" ↔ "komisan", "tomo" ↔ "tomochan").
 */
function tokensMatch(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length >= 4 && b.length >= 4) {
    return a.startsWith(b) || b.startsWith(a);
  }
  return false;
}

/**
 * Score how strongly a candidate wiki identity matches the series title.
 * Returns `null` when the wiki cannot plausibly be the same work.
 *
 * Two independent signals are required, so that a wiki sharing one common word
 * ("Memories Wiki", "Inside Wiki", "AlexWiki", "Hungry Shark Wiki") is rejected
 * while genuine romaji wikis ("Komi-san wa Komyushou Desu Wiki", "Oyasumi
 * Punpun Wiki", "Tomo-chan wa Onnanoko Wikia") are accepted:
 *
 *   1. At least one *distinctive* series token appears in the wiki identity.
 *   2. The wiki name carries information beyond the matched title words — i.e.
 *      it is not merely a bare subset of the title ("AlexWiki" for "BJ Alex").
 */
function scoreWikiIdentity(
  seriesTitle: string,
  seriesTokens: string[],
  sitename: string,
  subdomain: string,
  synonymTokens: string[][] = [],
): number | null {
  const siteClean = normalizeTitleForMatch(sitename.replace(/\bwiki\b|\bwikia\b/gi, ""));
  const hostClean = subdomain.replace(/-/g, " ");
  const titleClean = normalizeTitleForMatch(seriesTitle);
  if (!siteClean && !hostClean) return null;

  const wikiTokens = `${siteClean} ${hostClean}`.split(" ").filter(Boolean);

  // Signal 1: an exact full-title match is decisive.
  if (siteClean === titleClean || hostClean === titleClean) return 120;

  // Signal 2: an exact match against a known synonym (romaji title, alternate
  // translation) is equally decisive — this is how "Komi Can't Communicate"
  // finds the "Komi-san wa Komyushou Desu Wiki".
  for (const synTokens of synonymTokens) {
    if (synTokens.length === 0) continue;
    const covered = synTokens.filter((t) => wikiTokens.some((w) => tokensMatch(w, t)));
    if (covered.length === synTokens.length) return 115;
  }

  // Signal 3: single-word titles are the highest-risk case ("Shark" vs "Hungry
  // Shark Wiki", "BJ Alex" vs the generic "AlexWiki"). Only an exact identity
  // match is trustworthy here; anything else is a coincidence.
  if (seriesTokens.length <= 1) return null;

  // Signal 4: at least one distinctive series token must appear in the wiki name.
  const matchedSeriesTokens = seriesTokens.filter((t) =>
    wikiTokens.some((w) => tokensMatch(w, t)),
  );
  const distinctiveHits = matchedSeriesTokens.filter(isDistinctiveAnchor);
  if (distinctiveHits.length === 0) return null;

  const coverage = matchedSeriesTokens.length / seriesTokens.length;

  // Signal 4b: a subdomain that is *exactly* the series' distinctive leading
  // token is that series' own wiki. Subtitle-style titles ("Chiikawa: Nanka
  // Chiisakute Kawaii Yatsu", "JoJo's Bizarre Adventure Part 1: Phantom Blood")
  // bury the franchise name under several subtitle words, so coverage stays low
  // even for the correct wiki. But a wiki hosted at precisely that leading token
  // is very rarely a coincidence, so treat it as strong evidence rather than
  // demanding full coverage. Long-token guard keeps this from being generic.
  const hostAsSlug = hostClean.replace(/\s+/g, "");
  const leadingToken = distinctiveHits[0];
  if (
    seriesTokens.length >= 2 &&
    leadingToken &&
    leadingToken.length >= 5 &&
    hostAsSlug === leadingToken
  ) {
    return 80;
  }

  // Signal 5: a long wiki name that only brushes one title word is unrelated
  // ("The Yellow-Haired Villain ... Wants Happiness Wiki" for "Happiness").
  if (coverage < 0.5 && distinctiveHits.length < 2) {
    if (wikiTokens.length > seriesTokens.length + 4) return null;
  }

  let score = 0;
  score += Math.round(coverage * 60);
  score += distinctiveHits.length * 12;
  if (coverage === 1 && seriesTokens.length >= 2) score += 20;

  return score;
}

const BLOCKED_SERIES_WIKI_HOSTS: Record<string, string[]> = {
  "castle": ["castle.fandom.com", "castletv.fandom.com"],
  "astro king: shoukan yuusha dakedo kakyuu ninteisareta node maid harem wo tsukurimasu!": ["astro.fandom.com", "astroboy.fandom.com"],
  "get schooled": ["schooled.fandom.com", "thegoldbergs.fandom.com"],
};

function isBlockedSeriesWiki(seriesTitle: string, host: string): boolean {
  const blocked = new Set(BLOCKED_SERIES_WIKI_HOSTS[seriesTitle.toLowerCase().trim()] || []);
  return blocked.has(host.split("#")[0].toLowerCase());
}

/**
 * Discover a series' dedicated Fandom wiki through Fandom's own search index.
 * Returns a plain subdomain ("solo-leveling") or a hub target ("webtoon#PIGPEN").
 */
export async function discoverWikiViaUnifiedSearch(
  seriesTitle: string,
  synonyms: string[] = [],
): Promise<string | null> {
  if (!seriesTitle || isNonLatinTitle(seriesTitle)) return null;

  // De-duplicate the title list first. Callers routinely pass the series title
  // again as one of the synonyms (english + romaji + synonyms all mixed), and a
  // duplicate would otherwise consume one of the three query slots — that alone
  // made "Komi Can't Communicate" fail even though its romaji form resolves it.
  const seenForms = new Set<string>();
  const titleForms: string[] = [];
  for (const form of [seriesTitle, ...synonyms]) {
    const trimmed = (form || "").trim();
    if (!trimmed || isNonLatinTitle(trimmed)) continue;
    const key = trimmed.toLowerCase();
    if (seenForms.has(key)) continue;
    seenForms.add(key);
    titleForms.push(trimmed);
  }

  const queries = titleForms.slice(0, 3);
  if (queries.length === 0) return null;

  const seriesTokens = titleTokens(seriesTitle);
  if (seriesTokens.length === 0) return null;

  // Tokenized synonyms let the scorer recognise romaji / alternate titles
  // (e.g. "Komi-san wa Komyushou Desu" for "Komi Can't Communicate"). The series
  // title itself is excluded: it is already covered by the exact-match signals,
  // and letting it in as a "synonym" would let a single-word title pass the
  // single-word guard ("Shark" matching the "Hungry Shark Wiki").
  const seriesKey = normalizeTitleForMatch(seriesTitle);
  const synonymTokens = titleForms
    .filter((form) => normalizeTitleForMatch(form) !== seriesKey)
    .map((form) => titleTokens(form))
    .filter((t) => t.length > 0);

  // Every title form we can match a page name against.
  const allTitleForms = titleForms;

  const pageMatchesAnyTitle = (pageTitle: string): boolean => {
    const pageNorm = normalizeTitleForMatch(pageTitle);
    const pageTok = titleTokens(pageTitle).join(" ");
    return allTitleForms.some(
      (t) =>
        normalizeTitleForMatch(t) === pageNorm ||
        (pageTok.length > 0 && titleTokens(t).join(" ") === pageTok),
    );
  };

  const byWiki = new Map<string, AggregatedWiki>();

  // Fire all unified-search queries concurrently; merging dedupes by wiki, so
  // running them serially only added latency with no ordering benefit.
  const allHits = await Promise.all(queries.map((q) => fandomUnifiedSearch(q)));
  for (const hits of allHits) {
    for (const hit of hits) {
      if (!hit.subdomain) continue;

      const pageIsExact = pageMatchesAnyTitle(hit.pageTitle);

      // Non-English wikis (webtoon.fandom.com/de, /es, ...) surface as the
      // same subdomain; their casts are not usable for an English catalog.
      const url = (hit as { url?: string }).url || "";
      if (/\/\/[^/]+\.fandom\.com\/[a-z]{2}\//i.test(url)) continue;

      // Wikis from unrelated verticals (a TV show, game or band sharing the
      // series' name) can otherwise win on an exact name match and import the
      // wrong franchise's cast — exactly how the Bastard manhwa ended up with
      // the "Bastard!!" manga cast. Hub whitelists are exempt: they aggregate
      // anime/webtoon content by construction.
      // K1/F2: multi-series wikis host a page for almost any series, so a
      // hit there proves nothing about identity.
      if (isMultiSeriesWiki(hit.subdomain)) continue;
      const isHub = (HUB_WIKIS as readonly string[]).includes(hit.subdomain);
      if (!isHub) {
        const vertical = (hit.wikiHub || hit.hub || "").toLowerCase();
        if (vertical && !vertical.includes("anime") && !vertical.includes("comic") && !vertical.includes("book")) {
          continue;
        }
      }

      // Hub wikis (webtoon, vsbattles, ...) are shared by thousands of series, so
      // their sitename never matches a series title. They are only usable when
      // they carry a page named exactly like the series.
      if (isHub) {
        if (!pageIsExact) continue;
        const existingHub = byWiki.get(hit.subdomain);
        if (existingHub) {
          existingHub.hitCount += 1;
          if (!existingHub.exactPageTitles.includes(hit.pageTitle)) {
            existingHub.exactPageTitles.push(hit.pageTitle);
          }
        } else {
          byWiki.set(hit.subdomain, {
            subdomain: hit.subdomain,
            sitename: hit.sitename,
            score: 70,
            exactPageTitles: [hit.pageTitle],
            hub: hit.hub,
            hitCount: 1,
            // A hub is only accepted when it carries a page named exactly like
            // the series, which is decisive on its own.
            decisive: true,
          });
        }
        continue;
      }

      if (isGenericAggregatorWiki(hit.sitename, hit.subdomain)) continue;

      const identityScore = scoreWikiIdentity(
        seriesTitle,
        seriesTokens,
        hit.sitename,
        hit.subdomain,
        synonymTokens,
      );

      // NOTE: an exactly-matching page title is NOT sufficient evidence on its
      // own. Multi-series wikis (animax, isekai, otome-isekai, mysingingmonsters)
      // all host pages named after individual series, so accepting "page exists"
      // as identity lets them through as if they were dedicated wikis. Romaji-
      // named wikis ("Yagate Kimi ni Naru Wiki" for "Bloom Into You") are instead
      // recovered by the synonym signal above, because callers pass AniList
      // synonyms — that is the only trustworthy way to link the two names.
      if (identityScore === null) continue;

      // Scores >= 115 come only from the exact-name and exact-synonym signals.
      const isDecisive = identityScore >= 115;

      const existing = byWiki.get(hit.subdomain);
      if (existing) {
        existing.hitCount += 1;
        existing.score = Math.max(existing.score, identityScore);
        existing.decisive = existing.decisive || isDecisive;
        if (pageIsExact && !existing.exactPageTitles.includes(hit.pageTitle)) {
          existing.exactPageTitles.push(hit.pageTitle);
        }
      } else {
        byWiki.set(hit.subdomain, {
          subdomain: hit.subdomain,
          sitename: hit.sitename,
          score: identityScore,
          exactPageTitles: pageIsExact ? [hit.pageTitle] : [],
          hub: hit.hub,
          hitCount: 1,
          decisive: isDecisive,
        });
      }
    }
  }

  const ranked = Array.from(byWiki.values())
    .map((w) => ({
      ...w,
      // A wiki that has a page named exactly like the series is almost certainly it.
      score: w.score + (w.exactPageTitles.length > 0 ? 30 : 0) + Math.min(w.hitCount, 5),
    }))
    .sort((a, b) => b.score - a.score);

  // Minimum confidence before we accept a discovery. Weak candidates fall
  // through to the legacy subdomain-probing path instead of being trusted.
  const MIN_SCORE = 55;

  // Ambiguity gate: when several wikis claim the exact title identity (e.g. the
  // "Bastard" manga wiki vs the "bastard-webtoon" manhwa wiki vs the webtoon
  // hub page), a plain name match cannot tell them apart. Resolve among them
  // first — a disambiguated subdomain or a hub page wins over the bare slug,
  // which otherwise "decisively" resolves to the wrong franchise and imports
  // its entire cast.
  const titleKey = normalizeTitleForMatch(seriesTitle);
  const exactCandidates = ranked.filter(
    (w) =>
      w.score >= MIN_SCORE &&
      ((HUB_WIKIS as readonly string[]).includes(w.subdomain) ||
        normalizeTitleForMatch(w.sitename.replace(/\bwiki\b|\bwikia\b/gi, "")) === titleKey ||
        w.subdomain.replace(/-/g, " ") === titleKey),
  );
  if (exactCandidates.length > 1) {
    const resolvedAmbiguity = await resolveDisambiguatedCandidates(
      exactCandidates,
      seriesTitle,
      synonyms,
    );
    if (resolvedAmbiguity && !isBlockedSeriesWiki(seriesTitle, resolvedAmbiguity)) return resolvedAmbiguity;
  }

  for (const candidate of ranked.slice(0, 3)) {
    if (isMultiSeriesWiki(candidate.subdomain)) continue;
    if (candidate.score < MIN_SCORE) break;

    // Hub wikis need a concrete page title to be useful.
    if ((HUB_WIKIS as readonly string[]).includes(candidate.subdomain)) {
      const pageTitle = candidate.exactPageTitles[0];
      if (pageTitle) return `${candidate.subdomain}#${pageTitle.replace(/\s+/g, "_")}`;
      continue;
    }

    // Validate the wiki actually exists and carries content.
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 4000);
      const res = await fetch(
        `${apiUrl(candidate.subdomain)}?action=query&meta=siteinfo&siprop=general|statistics&format=json`,
        { headers: FANDOM_API_HEADERS, signal: controller.signal },
      );
      clearTimeout(timeoutId);
      if (!res.ok) continue;

      const json = await res.json();
      const sitename: string = json?.query?.general?.sitename || "";
      const articles: number = json?.query?.statistics?.articles || 0;
      if (!sitename) continue;
      if (isGenericAggregatorWiki(sitename, candidate.subdomain)) continue;

      // A wiki with no articles cannot supply characters.
      if (articles < 5) continue;

      // Identity was established by an exact name/synonym match, or by a hub
      // page titled exactly like the series — no further proof needed.
      //
      // A fuzzy match (partial token overlap) is different: it must additionally
      // prove it covers this series by exposing a page or category for it. This
      // is what keeps multi-series wikis (animax, isekai, mysingingmonsters) out
      // while allowing romaji-named dedicated wikis ("Komi-san wa Komyushou Desu
      // Wiki" for "Komi Can't Communicate") through — their *name* is the
      // synonym, but they never have a page titled with the English name.
      if (!candidate.decisive) {
        const siteNorm = normalizeTitleForMatch(sitename.replace(/\bwiki\b|\bwikia\b/gi, ""));
        const isExactName =
          siteNorm === normalizeTitleForMatch(seriesTitle) ||
          candidate.subdomain.replace(/-/g, " ") === normalizeTitleForMatch(seriesTitle);

        if (!isExactName) {
          const verified = await verifyWikiHasSeriesContent(
            candidate.subdomain,
            seriesTitle,
            synonyms,
          );
          if (!verified) continue;
        }
      }

      if (!isBlockedSeriesWiki(seriesTitle, candidate.subdomain)) return candidate.subdomain;
    } catch {
      // Try the next candidate.
    }
  }

  return null;
}

/**
 * Dynamically discover or verify the Fandom wiki subdomain for a series title and its synonyms.
 * Probes candidate MediaWiki endpoints via siteinfo without any hardcoding.
 */
export async function resolveFandomWikiSubdomain(
  seriesTitle: string,
  synonyms: string[] = [],
  minAnilistCharacters = 0,
): Promise<string | null> {
  const cacheKey = `${seriesTitle.toLowerCase().trim()}::${minAnilistCharacters}`;
  const cachedEntry = wikiSubdomainCache.get(cacheKey);
  if (typeof cachedEntry === "string" && isBlockedSeriesWiki(seriesTitle, cachedEntry)) {
    wikiSubdomainCache.delete(cacheKey);
  } else if (typeof cachedEntry === "string") {
    // K1: a bare multi-series entry is a known-wrong classification, not a
    // result. Fall through and re-resolve (the cleaned cache drops these
    // anyway; this guards any stale copy).
    if (!(cachedEntry && !cachedEntry.includes("#") && isMultiSeriesWiki(cachedEntry))) {
      return cachedEntry;
    }
  } else if (cachedEntry) {
    if (cachedEntry.until > Date.now()) return null;
    wikiSubdomainCache.delete(cacheKey);
  }

  // 1. Check known mappings first
  const toLookupKey = (s: string) =>
    s.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();

  const normalizedKey = toLookupKey(seriesTitle);
  if (KNOWN_WIKI_SUBDOMAINS[normalizedKey]) {
    const res = KNOWN_WIKI_SUBDOMAINS[normalizedKey];
    if (!isBlockedSeriesWiki(seriesTitle, res)) {
      wikiSubdomainCache.set(cacheKey, res);
      return res;
    }
  }
  for (const syn of synonyms) {
    const synKey = toLookupKey(syn || "");
    if (KNOWN_WIKI_SUBDOMAINS[synKey]) {
      const res = KNOWN_WIKI_SUBDOMAINS[synKey];
      if (!isBlockedSeriesWiki(seriesTitle, res)) {
        wikiSubdomainCache.set(cacheKey, res);
        return res;
      }
    }
  }

  // 2. Cross-wiki discovery via Fandom's own search index. This finds the real
  //    dedicated wiki (e.g. "komisan", "bj-alex", "the-tutorial-is-too-hard")
  //    instead of guessing subdomains, and is far cheaper than probing dozens
  //    of candidates. Falls through to probing when nothing is confident.
  const discovered = await discoverWikiViaUnifiedSearch(seriesTitle, synonyms);
  if (discovered && !discovered.includes("#") && !isBlockedSeriesWiki(seriesTitle, discovered)) {
    wikiSubdomainCache.set(cacheKey, discovered);
    return discovered;
  }
  // A hub section is a weak result: keep looking through legacy probing for a
  // dedicated wiki, and only fall back to the hub when probing finds nothing.

  const cleanTitle = (raw: string) =>
    raw
      .replace(/['']/g, "")
      .replace(/,/g, "")
      .replace(/\([^)]*\)/g, "")
      .replace(/\[[^\]]*\]/g, "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "") // strip diacritics: Pokémon → Pokemon, Märchen → Marchen
      .replace(/ñ/g, "n")
      .replace(/ç/g, "c")
      .trim();

  const toSlug = (str: string) =>
    str.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

  const toNoHyphen = (str: string) => str.toLowerCase().replace(/[^a-z0-9]/g, "");

  const cleaned = cleanTitle(seriesTitle);
  const candidates: string[] = [];

  // Generate romanization variants for common Japanese vowel patterns.
  // Many Fandom wikis use romaji subdomains with doubled vowels (e.g. "haikyuu" not "haikyu",
  // "yuuyuu" not "yuyu", "shuumatsu" not "shumatsu"). Also handle "ou"→"o", "uu"→"u" reverse.
  const generateRomajiVariants = (slug: string): string[] => {
    const variants: string[] = [];
    // Double single vowels: a→aa, i→ii, u→uu, e→ee, o→oo
    // Only apply to the last word segment (most romaji doubling is on final vowel)
    const parts = slug.split("-");
    if (parts.length > 0) {
      const last = parts[parts.length - 1];
      const otherParts = parts.slice(0, -1).join("-");
      // Try doubling the last vowel if the word ends in a single vowel
      const m = last.match(/([aiueo])([^aiueo]*)$/);
      if (m) {
        const doubled = last.replace(/([aiueo])([^aiueo]*)$/, (match, v, rest) => v + v + rest);
        variants.push(otherParts ? `${otherParts}-${doubled}` : doubled);
      }
      // "ou" → "o" (e.g. "shuumatsukoukoku" might be "shumatsukokoku")
      if (last.includes("ou")) {
        variants.push(otherParts ? `${otherParts}-${last.replace(/ou/g, "o")}` : last.replace(/ou/g, "o"));
      }
    }
    return variants;
  };

  // Acronyms (e.g., "The Beginning After the End" -> "tbate", "Omniscient Reader's Viewpoint" -> "orv")
  // A bare acronym can collide with a completely unrelated wiki that merely spells the same
  // initials ("Inside Mari" -> "mari" hits a 2-page dead wiki; "Mission In the Apocalypse" ->
  // "mia" hits M.I.A. the rapper). Collect them so they can be held to content verification.
  const acronymCandidates: string[] = [];
  const allWords = cleaned.split(/\s+/).filter(Boolean);
  if (allWords.length > 1) {
    acronymCandidates.push(allWords.map((w) => w[0]?.toLowerCase()).join(""));
  }
  const nonStopWords = allWords.filter((w) => !["the", "of", "a", "an", "and"].includes(w.toLowerCase()));
  if (nonStopWords.length > 1) {
    acronymCandidates.push(nonStopWords.map((w) => w[0]?.toLowerCase()).join(""));
  }
  candidates.push(...acronymCandidates);

  // Full slug and variations
  const baseSlug = toSlug(cleaned);
  candidates.push(baseSlug);
  candidates.push(toNoHyphen(cleaned));

  // Romaji variants: try doubled vowels and "ou"→"o" conversions
  // e.g. "haikyu" → "haikyuu", "baki" → "bakii", etc.
  for (const variant of generateRomajiVariants(baseSlug)) {
    candidates.push(variant);
  }
  for (const variant of generateRomajiVariants(toNoHyphen(cleaned))) {
    candidates.push(variant);
  }

  // Progressive truncation: try shorter versions of multi-word slugs
  // e.g. "grand-blue-dreaming" → "grand-blue", "welcome-to-demon-school-iruma-kun" → "welcome-to-demon-school"
  // This handles cases where Fandom wikis use truncated series titles
  if (baseSlug.includes("-")) {
    const slugParts = baseSlug.split("-").filter(Boolean);
    if (slugParts.length >= 3) {
      // Try progressively shorter versions (remove last word each time)
      for (let len = slugParts.length - 1; len >= 2; len--) {
        candidates.push(slugParts.slice(0, len).join("-"));
      }
    }
  }

  // Unicode normalization is handled in cleanTitle (NFD decomposition).
  // baseSlug and toNoHyphen(cleaned) already use ASCII-normalized text.
  // For synonyms that might contain accented characters, also generate ASCII variants inline.

  // Distinctive last word: for titles like "Goodnight Punpun" where the wiki is just "punpun",
  // try the last word as a standalone candidate. These are deprioritized (added to shortAcronyms)
  // to be tried only after all full-slug candidates have been exhausted, and are accepted only
  // under very strict verification to avoid mega-franchise false positives like "pokemon" or "friends".
  const COMMON_WORDS = new Set([
    "adventures", "friends", "hero", "heroes", "school", "academy", "love", "war", "world", "life",
    "story", "tales", "chronicles", "legends", "dream", "dreams", "magic", "power", "powers",
    "game", "games", "online", "fantasy", "romance", "comedy", "drama", "action", "mystery",
    "monster", "monsters", "dragon", "dragons", "demon", "demons", "angel", "angels", "god", "gods",
    "king", "kings", "queen", "queens", "prince", "princess", "knight", "knights", "samurai", "ninja",
  ]);
  const lastWordCandidates: string[] = [];
  if (allWords.length >= 2) {
    const lastWord = allWords[allWords.length - 1];
    const lastSlug = toSlug(lastWord);
    if (lastSlug.length >= 4 && !COMMON_WORDS.has(lastSlug)) {
      lastWordCandidates.push(lastSlug);
      lastWordCandidates.push(toNoHyphen(lastWord));
    }
    // Also try first word for cases like "Homunculus" (single wiki matches first word)
    const firstWord = allWords[0];
    const firstSlug = toSlug(firstWord);
    if (firstSlug.length >= 4 && firstSlug !== lastSlug && !COMMON_WORDS.has(firstSlug)) {
      lastWordCandidates.push(firstSlug);
    }
  }

  // Single-word candidates (acronyms and last-word fallbacks) are dangerous because they can match
  // huge unrelated franchise wikis ("pokemon", "friends", "marvel", etc.). See below for the set,
  // built once every acronym (title + synonyms) has been collected.

  // Stripped prefixes (e.g., "the-", "solo-", "im-the-", "i-am-the-", "revenge-of-the-")
  const prefixes = [/^the-/, /^solo-/, /^im-the-/, /^i-am-the-/, /^revenge-of-the-/, /^revenge-of-/];
  for (const p of prefixes) {
    if (p.test(baseSlug)) {
      candidates.push(baseSlug.replace(p, ""));
    }
  }

  // Colon-based subtitles: try just the part before the colon
  // e.g., "Demon Slayer: Kimetsu no Yaiba" → "demon-slayer" and "kimetsu-no-yaiba"
  if (seriesTitle.includes(":") || seriesTitle.includes("–") || seriesTitle.includes("-")) {
    const parts = seriesTitle.split(/[:–]/).map((p) => p.trim()).filter(Boolean);
    for (const part of parts) {
      const pClean = cleanTitle(part);
      if (pClean.length > 3) {
        candidates.push(toSlug(pClean));
        candidates.push(toNoHyphen(pClean));
      }
    }
  }

  // Common transliteration / title swaps in webtoons / manhwa / manga
  const slugSwaps: [RegExp, string][] = [
    [/that-returned/, "who-returned"],
    [/who-returned/, "that-returned"],
    [/machine$/, "mashine"],
    [/machine$/, "mashin"],
    [/cant/, "can-t"],
    [/can-t/, "cant"],
    [/isnt/, "isn-t"],
    [/isn-t/, "isnt"],
    [/swordmaster(?!s)/, "swordmasters"],
    [/main-player/, "player-of-the-academy"],
    [/player-of-the-academy/, "main-player"],
    [/an-academy-player/, "the-player-of-the-academy"],
    [/academy-player/, "player-of-the-academy"],
    [/the-frozen-player-returns/, "return-of-the-frozen-player"],
    [/frozen-player-returns/, "return-of-the-frozen-player"],
  ];
  for (const [pat, rep] of slugSwaps) {
    if (pat.test(baseSlug)) {
      candidates.push(baseSlug.replace(pat, rep));
    }
  }

  // Class/rank transformations (e.g. fff-class -> fffclass, s-class -> sclass)
  const classPatterns: [RegExp, string][] = [
    [/([a-z0-9]+)-(class|rank|grade|tier|level)/gi, "$1$2"],
    [/([a-z0-9]+)(class|rank|grade|tier|level)/gi, "$1-$2"],
  ];
  for (const [pat, rep] of classPatterns) {
    if (pat.test(baseSlug)) {
      candidates.push(baseSlug.replace(pat, rep));
    }
  }

  // Synonyms candidates
  for (const syn of synonyms) {
    if (!syn || typeof syn !== "string") continue;
    // Skip non-Latin synonyms (CJK, Thai, etc.)
    if (/^[\p{Script=Han}\p{Script=Hangul}\p{Script=Katakana}\p{Script=Hiragana}\p{Script=Thai}]/u.test(syn)) continue;
    const cSyn = cleanTitle(syn);
    if (!cSyn) continue;
    const synSlug = toSlug(cSyn);
    candidates.push(synSlug);
    candidates.push(toNoHyphen(cSyn));

    // Romaji variants for synonyms too
    for (const variant of generateRomajiVariants(synSlug)) {
      candidates.push(variant);
    }
    for (const variant of generateRomajiVariants(toNoHyphen(cSyn))) {
      candidates.push(variant);
    }

    const synWords = cSyn.split(/\s+/).filter(Boolean);
    if (synWords.length > 1) {
      const acr = synWords.map((w) => w[0]?.toLowerCase()).join("");
      acronymCandidates.push(acr);
      candidates.push(acr);
    }
    const synNonStopWords = synWords.filter((w) => !["the", "of", "a", "an", "and"].includes(w.toLowerCase()));
    if (synNonStopWords.length > 1) {
      const acr = synNonStopWords.map((w) => w[0]?.toLowerCase()).join("");
      acronymCandidates.push(acr);
      candidates.push(acr);
    }
    for (const p of prefixes) {
      if (p.test(synSlug)) {
        candidates.push(synSlug.replace(p, ""));
      }
    }
    for (const [pat, rep] of slugSwaps) {
      if (pat.test(synSlug)) {
        candidates.push(synSlug.replace(pat, rep));
      }
    }
    for (const [pat, rep] of classPatterns) {
      if (pat.test(synSlug)) {
        candidates.push(synSlug.replace(pat, rep));
      }
    }
    // Colon splits for synonyms
    if (syn.includes(":")) {
      const parts = syn.split(":").map((p) => p.trim()).filter(Boolean);
      for (const part of parts) {
        const pClean = cleanTitle(part);
        if (pClean.length > 3) {
          candidates.push(toSlug(pClean));
          candidates.push(toNoHyphen(pClean));
        }
      }
    }
  }

  // Filter acronyms that are too short (<= 3 chars) and can match unrelated wikis;
  // only keep them if nothing else works (try longer candidates first).
  const longCandidates: string[] = [];
  const shortAcronyms: string[] = [];
  for (const c of Array.from(new Set(candidates.filter(Boolean)))) {
    if (c.length <= 3) {
      shortAcronyms.push(c);
    } else {
      longCandidates.push(c);
    }
  }

  // Single-word candidates (acronyms and last-word fallbacks) are dangerous because they can match
  // huge unrelated franchise wikis ("pokemon", "friends", "marvel", etc.). Acronyms especially: a
  // 2-4 letter candidate can coincide with an unrelated wiki sharing those initials ("Inside Mari"
  // -> "mari", "Mission In the Apocalypse" -> "mia" = M.I.A. the rapper), so they must prove coverage
  // via content, not just spelling. Built here so title AND synonym acronyms are all included.
  const singleWordCandidates = new Set([...lastWordCandidates, ...acronymCandidates]);

  // Last-word candidates are tried after everything else (they're low-priority fallbacks)
  const uniqueCandidates = [...longCandidates, ...shortAcronyms, ...lastWordCandidates];

  // Probing dozens of guessed subdomains is the slow path. Give it a hard time
  // budget so a full-catalog sweep cannot stall on unresolvable series.
  const probeDeadline = Date.now() + 20_000;

  /** Probe a single candidate subdomain. Returns {cand, articles, isVerified, sitename, mainpage} or null. */
  async function probeCandidate(cand: string): Promise<{
    cand: string;
    articles: number;
    isVerified: boolean;
    isSingleWordFallback: boolean;
  } | null> {
    if (Date.now() > probeDeadline) return null;
    if (isMultiSeriesWiki(cand)) return null;
    const isSingleWordFallback = singleWordCandidates.has(cand);
    // If we already found a decent match, skip short acronyms (likely false positives)
    // Note: this check is done outside since bestCand/maxArticles are shared state.
    // We'll filter before dispatching to keep it simple.
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 3500);
      const res = await fetch(`${apiUrl(cand)}?action=query&meta=siteinfo&siprop=general|statistics&format=json`, {
        headers: FANDOM_API_HEADERS,
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      if (!res.ok) return null;
      const json = await res.json();
      if (!json?.query?.general?.sitename) return null;

      const sitename: string = json.query.general.sitename || "";
      const mainpage: string = json.query.general.mainpage || "";
      const articles = json?.query?.statistics?.articles || 0;

      // Skip tiny unrelated wikis for short acronym candidates
      if (cand.length <= 3 && articles < 15) return null;

      // Relevance check
      const siteNorm = normalizeTitleForMatch(sitename.replace(/\bwiki\b|\bwikia\b/gi, ""));
      const mainNorm = normalizeTitleForMatch(mainpage.replace(/\bwiki\b|\bwikia\b/gi, ""));
      const nameWords = new Set([...siteNorm.split(" "), ...mainNorm.split(" ")].filter(Boolean));

      const wordsMatch = (token: string) =>
        [...nameWords].some((w) => tokensMatch(w, token));

      const initials = [...nameWords].map((w) => w[0]).join("");
      const acronymRelevant =
        initials === cand ||
        initials === `the${cand}`;

      const titleWordTokens = toSlug(seriesTitle)
        .split("-")
        .filter((t) => t.length > 2 && !MATCH_STOPWORDS.has(t));
      const candWordTokens = cand.split("-").filter((t) => t.length > 2);

      const isRelevant =
        acronymRelevant ||
        titleWordTokens.some(wordsMatch) ||
        candWordTokens.some(wordsMatch) ||
        siteNorm === normalizeTitleForMatch(seriesTitle);

      // For short acronyms (<= 4 chars), require strict relevance
      if (cand.length <= 4 && !isRelevant) return null;

      // For single-word fallbacks (e.g. "punpun", "pokemon"), strict sitename check
      if (isSingleWordFallback) {
        const slugTitle = toSlug(seriesTitle);
        const exactWordMatch = siteNorm === cand.toLowerCase() ||
          siteNorm === `${cand.toLowerCase()} wiki` ||
          siteNorm.replace(/\s+/g, "-").includes(slugTitle) ||
          mainNorm.replace(/\s+/g, "-").includes(slugTitle);
        const isSmallDistinctiveWiki = articles < 1000 &&
          ([...nameWords].some((w) => tokensMatch(w, cand.toLowerCase())));
        if (!exactWordMatch && !isSmallDistinctiveWiki) return null;
        if (articles < 10) return null;
      }

      // Content-based verification for relevant longer candidates
      const isVerified = isRelevant
        ? await verifyWikiHasSeriesContent(cand, seriesTitle, synonyms)
        : articles > 500;

      // Single-word fallbacks additionally require content verification
      if (isSingleWordFallback && !isVerified) return null;

      // K1/F3: a prefix-only guess ("the-genius") must prove identity beyond
      // a shared opening — verified content AND sitename token coverage of
      // the full title (or an exact sitename). Partial overlap is the
      // collision that mapped 7 unrelated titles onto one wiki.
      if (isPrefixOnlyCandidate(seriesTitle, cand)) {
        const covered = titleWordTokens.filter(wordsMatch).length;
        const coverage = covered / Math.max(1, titleWordTokens.length);
        const exactSite = siteNorm === normalizeTitleForMatch(seriesTitle);
        if (!isVerified || (!exactSite && coverage < 0.8)) return null;
      }

      return { cand, articles, isVerified, isSingleWordFallback };
    } catch {
      return null;
    }
  }

  // Run probes in parallel with concurrency limit (6 concurrent requests)
  const CONCURRENCY = 6;
  let bestCand: string | null = null;
  let maxArticles = -1;
  let bestVerified = false;

  // Process candidates in batches
  for (let i = 0; i < uniqueCandidates.length; i += CONCURRENCY) {
    if (Date.now() > probeDeadline) break;

    // Skip short acronyms if we already have a decent verified match
    const batch = uniqueCandidates
      .slice(i, i + CONCURRENCY)
      .filter((cand) => !(cand.length <= 3 && bestCand && maxArticles >= 10));

    if (batch.length === 0) continue;

    const results = await Promise.allSettled(batch.map(probeCandidate));

    for (const result of results) {
      if (result.status !== "fulfilled" || !result.value) continue;
      const { cand, articles, isVerified } = result.value;

      // Prefer verified results over unverified ones
      if (isVerified && !bestVerified) {
        bestCand = cand;
        maxArticles = articles;
        bestVerified = true;
        continue;
      }

      // If we already have a verified result, only replace with another verified one that's bigger
      if (bestVerified && !isVerified) continue;

      if (articles > maxArticles) {
        maxArticles = articles;
        bestCand = cand;
        if (articles > 500 && isVerified) {
          break;
        }
      }
    }

    if (bestVerified && maxArticles > 500) break;
  }

  if (bestCand) {
    wikiSubdomainCache.set(cacheKey, bestCand);
    persistWikiCache(wikiSubdomainCache);
    return bestCand;
  }

  // Hub sections carry only a handful of characters. Even when AniList has a
  // thin cast, a dedicated wiki that unified search missed (e.g. Dungeon
  // Odyssey → dungeon-odyssey.fandom.com) is always preferable to a hub page
  // ("koreanwebtoons#Dungeon_Odyssey") — the hub was the cause of 60+ catalog
  // items being mapped to empty aggregator pages. Try the title-slug probe
  // before falling back to any hub.
  if (discovered && minAnilistCharacters < 10) {
    const slugGuess = toSlug(cleaned);
    if (slugGuess && slugGuess.length >= 4) {
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 4000);
        const res = await fetch(
          `${apiUrl(slugGuess)}?action=query&meta=siteinfo&siprop=general|statistics&format=json`,
          { headers: FANDOM_API_HEADERS, signal: controller.signal },
        );
        clearTimeout(timeoutId);
        if (res.ok) {
          const json = await res.json();
          const articles: number = json?.query?.statistics?.articles || 0;
          const verified = articles >= 5 && (await verifyWikiHasSeriesContent(slugGuess, seriesTitle, synonyms));
          if (verified) {
            wikiSubdomainCache.set(cacheKey, slugGuess);
            persistWikiCache(wikiSubdomainCache);
            return slugGuess;
          }
        }
      } catch {
        // fall through to hub
      }
    }
    wikiSubdomainCache.set(cacheKey, discovered);
    persistWikiCache(wikiSubdomainCache);
    return discovered;
  }

  // Hub fallbacks carry only a handful of characters and are only useful as a
  // supplement when AniList itself has a thin cast. Skip the (expensive, up to
  // ~25 network calls) hub probing entirely when the result would be discarded.
  if (minAnilistCharacters < 10) {
    // 2. Hub wiki fallback (e.g. koreanwebtoons.fandom.com)
    const hubResult = await findWikiFromHub(seriesTitle, synonyms);
    if (hubResult) {
      wikiSubdomainCache.set(cacheKey, hubResult);
      persistWikiCache(wikiSubdomainCache);
      return hubResult;
    }

    // 3. Multi-series hub wiki fallback (e.g. webtoon#PIGPEN, vsbattles#God_of_Blackfield)
    const hubProbe = await probeHubWikis(seriesTitle, synonyms);
    if (hubProbe) {
      wikiSubdomainCache.set(cacheKey, hubProbe);
      persistWikiCache(wikiSubdomainCache);
      return hubProbe;
    }
  }

  wikiSubdomainCache.set(cacheKey, { miss: true, until: Date.now() + WIKI_NEGATIVE_TTL_MS });
  persistWikiCache(wikiSubdomainCache);
  return null;
}

const PLACEHOLDER_IMAGE_PATTERNS = [
  "placeholder",
  "default.jpg",
  "_default.",
  "originaldefault.",
  "default-profile",
  "default_profile",
  "no_image",
  "no-image",
  "noimage",
  "nopicavailable",
  "no_pic_available",
  "no_photo_available",
  "no_picture_available",
  "image_not_available",
  "personholder",
  "profile-icon",
  "ucp-internal-test-starter-commons",
  "wiki_character.jpeg",
  "wiki_product.jpeg",
  "webcomic_webtoon_thumbnail",
];

const PLACEHOLDER_FILENAME_RE = /\/(?:male|female|ina|absent|mibi|example|logo|noavail|default)\.(?:png|jpe?g|webp|gif)(?:[/?#]|$)/i;

export function isPlaceholderImageUrl(url: string): boolean {
  const lower = url.toLowerCase();
  return (
    PLACEHOLDER_IMAGE_PATTERNS.some((pat) => lower.includes(pat)) ||
    PLACEHOLDER_FILENAME_RE.test(lower)
  );
}

/**
 * Fetch character image directly from Fandom MediaWiki pageimages API.
 * Follows redirects and tests aliases and search matches automatically.
 */
export async function fetchCharacterImage(
  wikiSubdomain: string,
  name: string,
  aliases: string[] = [],
  options?: { throwOnTransient?: boolean },
): Promise<string | null> {
  const cacheKey = `fandom:charimg:${wikiSubdomain}:${name.toLowerCase()}`;
  const cached = cacheGet<string | null>(cacheKey);
  if (cached !== null) return cached;

  const { subdomain, pageTitle } = parseWikiTarget(wikiSubdomain);
  if (!subdomain) return null;
  if (options?.throwOnTransient) assertHubRosterCooldown();

  const candidateNames = Array.from(new Set([name, ...aliases].filter(Boolean)));

  // 1. Direct pageimages query for ALL candidate names in ONE request.
  //    MediaWiki accepts pipe-separated titles, so a single round trip replaces
  //    up to 4 sequential fetches (one per name/alias).
  try {
    const params = new URLSearchParams({
      action: "query",
      titles: candidateNames.join("|"),
      redirects: "1",
      prop: "pageimages",
      piprop: "original|thumbnail",
      pithumbsize: "600",
      format: "json",
    });

    const res = await fetch(`${apiUrl(subdomain)}?${params}`, {
      headers: FANDOM_API_HEADERS,
      // No signal here previously: a hung wiki response stalled the caller
      // (and the lore sync's advisory lock) forever.
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok && options?.throwOnTransient) {
      const transient = transientHubRosterError(res, `image "${name}"`);
      if (transient) throw transient;
    }
    if (res.ok) {
      const json = await res.json();
      const pages = json.query?.pages || {};
      for (const pageId of Object.keys(pages)) {
        if (pageId === "-1") continue;
        const p = pages[pageId];
        const src = p.original?.source || p.thumbnail?.source;
        if (src && !isPlaceholderImageUrl(src)) {
          cacheSet(cacheKey, src, FANDOM_CACHE_TTL);
          return src;
        }
      }
    }
  } catch (e) {
    if (options?.throwOnTransient) {
      if (e instanceof FandomTransientError) throw e;
      throw new FandomTransientError(
        `Fandom hub roster network error fetching image "${name}": ${e instanceof Error ? e.message : String(e)}`,
        { cause: e },
      );
    }
    // Fall through to search.
  }

  // 2. OpenSearch search for page title then query pageimages (only on dedicated wikis to avoid cross-series pollution on hubs)
  if (!pageTitle) {
    const searchCandidates = candidateNames.slice(0, 3);
    // Fetch search results for all candidates concurrently.
    const searchResults = await Promise.allSettled(
      searchCandidates.map((cand) => searchPages(subdomain, cand, 3, options).then((titles) => ({ cand, titles })))
    );

    // Collect all qualifying page titles across candidates, in candidate order.
    const pageTitlesToQuery: string[] = [];
    for (const r of searchResults) {
      if (r.status !== "fulfilled") {
        if (options?.throwOnTransient && r.reason instanceof FandomTransientError) throw r.reason;
        continue;
      }
      const { cand, titles } = r.value;
      const normCand = cand.toLowerCase().replace(/[^a-z0-9]/g, "");
      for (const title of titles) {
        if (title.includes("/") || title.includes(":")) continue; // avoid subpages or category pages
        const normTitle = title.toLowerCase().replace(/[^a-z0-9]/g, "");
        if (!normTitle.includes(normCand) && !normCand.includes(normTitle)) continue;
        pageTitlesToQuery.push(title);
      }
    }

    // Batch all qualifying titles into a single pageimages query.
    if (pageTitlesToQuery.length > 0) {
      try {
        const params = new URLSearchParams({
          action: "query",
          titles: pageTitlesToQuery.join("|"),
          redirects: "1",
          prop: "pageimages",
          piprop: "original|thumbnail",
          pithumbsize: "600",
          format: "json",
        });

        const res = await fetch(`${apiUrl(subdomain)}?${params}`, {
          headers: FANDOM_API_HEADERS,
          signal: AbortSignal.timeout(20000),
        });
        if (!res.ok && options?.throwOnTransient) {
          const transient = transientHubRosterError(res, `image "${name}"`);
          if (transient) throw transient;
        }
        if (res.ok) {
          const json = await res.json();
          const pages = json.query?.pages || {};
          for (const pageId of Object.keys(pages)) {
            if (pageId === "-1") continue;
            const p = pages[pageId];
            const src = p.original?.source || p.thumbnail?.source;
            if (src && !isPlaceholderImageUrl(src)) {
              cacheSet(cacheKey, src, FANDOM_CACHE_TTL);
              return src;
            }
          }
        }
      } catch (e) {
        if (options?.throwOnTransient) {
          if (e instanceof FandomTransientError) throw e;
          throw new FandomTransientError(
            `Fandom hub roster network error fetching image "${name}": ${e instanceof Error ? e.message : String(e)}`,
            { cause: e },
          );
        }
        // ignore
      }
    }
  }

  // 3. Fallback: extract infobox/gallery image filenames from wikitext and resolve via imageinfo.
  if (!pageTitle) {
    for (const cand of candidateNames.slice(0, 2)) {
      const raw = await fetchWikitext(subdomain, cand, options);
      if (!raw) continue;
      const wt = await expandInfoboxTemplates(subdomain, raw, options);
      const galleryFiles = [...wt.matchAll(/<gallery[^>]*>([\s\S]*?)<\/gallery>/gi)]
        .flatMap((m) => m[1].split(/\r?\n/).map((line) => line.split("|")[0].trim()))
        .filter((f) => /\.(png|jpe?g|webp|gif)$/i.test(f));
      const fieldFiles = [...wt.matchAll(/\|\s*image\d*\s*=\s*(?:\[\[(?:File:|Image:)?([^|\]]+)|([^|\n<\[]{3,}\.(?:png|jpe?g|webp|gif)))/gi)]
        .map((m) => (m[1] || m[2] || "").trim())
        .filter(Boolean);
      const files = [...fieldFiles, ...galleryFiles].slice(0, 3);
      for (const f of files) {
        const url = await resolveWikiFileUrl(subdomain, f, options);
        if (url && !isPlaceholderImageUrl(url)) {
          cacheSet(cacheKey, url, FANDOM_CACHE_TTL);
          return url;
        }
      }
    }
  }

  return null;
}

/**
 * Fetch raw wikitext for a page title from Fandom.
 * Returns null if page doesn't exist.
 */
export async function fetchWikitext(
  wikiSubdomain: string,
  pageTitle: string,
  options?: { throwOnTransient?: boolean },
): Promise<string | null> {
  if (options?.throwOnTransient) assertHubRosterCooldown();
  const params = new URLSearchParams({
    action: "query",
    titles: pageTitle,
    redirects: "1",
    prop: "revisions",
    rvprop: "content",
    rvslots: "main",
    format: "json",
    formatversion: "2",
  });

  let res: Response;
  try {
    res = await fetch(`${apiUrl(wikiSubdomain)}?${params}`, {
      headers: FANDOM_API_HEADERS,
      signal: AbortSignal.timeout(20000),
    });
  } catch (e) {
    if (options?.throwOnTransient) {
      throw new FandomTransientError(
        `Fandom hub roster network error fetching wikitext "${pageTitle}": ${e instanceof Error ? e.message : String(e)}`,
        { cause: e },
      );
    }
    return null;
  }
  if (!res.ok) {
    if (options?.throwOnTransient) {
      const transient = transientHubRosterError(res, `wikitext "${pageTitle}"`);
      if (transient) throw transient;
    }
    return null;
  }

  let json: {
    query?: {
      pages?: Array<{
        missing?: boolean;
        revisions?: Array<{
          slots?: {
            main?: {
              content?: string;
            };
          };
        }>;
      }>;
    };
  };
  try {
    json = await res.json();
  } catch (e) {
    if (options?.throwOnTransient) {
      throw new FandomTransientError(
        `Fandom hub roster invalid response fetching wikitext "${pageTitle}": ${e instanceof Error ? e.message : String(e)}`,
        { cause: e },
      );
    }
    return null;
  }
  const page = json.query?.pages?.[0];
  if (isMissingPage(page)) return null;

  const content = page.revisions?.[0]?.slots?.main?.content ?? null;
  if (!content) return null;

  // If content still contains a raw redirect (e.g. double redirect or custom format), follow it
  const redirectMatch = content.match(/^#REDIRECT\s*\[\[([^\]]+)\]\]/i);
  if (redirectMatch?.[1]) {
    const targetTitle = redirectMatch[1].trim();
    if (targetTitle !== pageTitle) {
      return fetchWikitext(wikiSubdomain, targetTitle, options);
    }
  }

  return content;
}

/**
 * Expand transcluded per-character infobox templates (e.g. `{{Baam infobox}}`)
 * so debut, image, and relation parsers read the actual fields.
 */
async function expandInfoboxTemplates(
  wikiSubdomain: string,
  wikitext: string,
  options?: { throwOnTransient?: boolean },
): Promise<string> {
  if (/^\s*\|(?:first_appearance|debut|manhwa|manga|webtoon)\s*=/im.test(wikitext)) {
    return wikitext;
  }
  const tplNames = Array.from(
    new Set(
      [...wikitext.matchAll(/\{\{\s*([^\n|{}]*\binfobox\b[^\n|{}]*?)\s*(?:\||\}\})/gi)]
        .map((m) => m[1].trim())
        .filter((name) => name.length > 0 && !name.toLowerCase().startsWith("template:")),
    ),
  ).slice(0, 2);
  if (tplNames.length === 0) return wikitext;

  const parts = await Promise.all(
    tplNames.map((tpl) => fetchWikitext(wikiSubdomain, `Template:${tpl}`, options)),
  );
  const expanded = parts.filter((p): p is string => Boolean(p)).join("\n");
  return expanded ? `${expanded}\n${wikitext}` : wikitext;
}

/**
 * Search for character pages on a Fandom wiki.
 * Returns list of page titles matching the query.
 */
export async function searchPages(
  wikiSubdomain: string,
  query: string,
  limit = 10,
  options?: { throwOnTransient?: boolean },
): Promise<string[]> {
  if (options?.throwOnTransient) assertHubRosterCooldown();
  const params = new URLSearchParams({
    action: "opensearch",
    search: query,
    limit: String(limit),
    format: "json",
  });

  let res: Response;
  try {
    res = await fetch(`${apiUrl(wikiSubdomain)}?${params}`, {
      headers: FANDOM_API_HEADERS,
      signal: AbortSignal.timeout(20000),
    });
  } catch (e) {
    if (options?.throwOnTransient) {
      throw new FandomTransientError(
        `Fandom hub roster network error searching "${query}": ${e instanceof Error ? e.message : String(e)}`,
        { cause: e },
      );
    }
    return [];
  }
  if (!res.ok) {
    if (options?.throwOnTransient) {
      const transient = transientHubRosterError(res, `search "${query}"`);
      if (transient) throw transient;
    }
    return [];
  }

  try {
    const json = await res.json();
    // OpenSearch format: [query, [titles], [descriptions], [urls]]
    return (json[1] as string[]) ?? [];
  } catch (e) {
    if (options?.throwOnTransient) {
      throw new FandomTransientError(
        `Fandom hub roster invalid response searching "${query}": ${e instanceof Error ? e.message : String(e)}`,
        { cause: e },
      );
    }
    return [];
  }
}

/**
 * Strips noisy MediaWiki markup and extracts high-signal sections
 * (Synopsis, History, Relationships, Background) under 5500 chars to avoid 503 spikes.
 */
export function cleanWikitextForLLM(wikitext: string, maxChars = 5500): string {
  // Extract high-value relationship blocks or infobox fields before stripping
  const relBlock = wikitext.match(/(?:<!--\s*Relationships\s*-->|==+\s*(?:Relationships?|Connections?)\s*==+)[\s\S]*?(?=(?:<!--|==+|\}\}))/i);
  const infoRelMatches = wikitext.match(/\|(?:relatives?|friends?|allies|enemies?|lover|spouse|family|affiliations?|partner|master|disciple)\s*=[^|}]+/gi);

  // 1. Strip comments, ref tags, image embeds
  let text = wikitext
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<ref[\s\S]*?<\/ref>/gi, "")
    .replace(/<ref[^>]*\/>/gi, "")
    .replace(/\[\[(?:File|Image|Category):[^\]]*\]\]/gi, "");

  // 2. Look for high-signal sections: Relationships, History, Biography, Overview
  const relMatch = text.match(/==+\s*(?:Relationships?|Connections?)\s*==+[\s\S]*?(?===+|$)/i);
  const histMatch = text.match(/==+\s*(?:History|Biography|Plot|Synopsis|Story|Arcs?)\s*==+[\s\S]*?(?===+|$)/i);
  const bgMatch = text.match(/==+\s*(?:Background|Overview|Personality|Appearance)\s*==+[\s\S]*?(?===+|$)/i);

  let highSignal = "";
  if (relBlock) highSignal += `\n== Infobox Relationships ==\n${relBlock[0]}\n`;
  else if (infoRelMatches) highSignal += `\n== Infobox Relationships ==\n${infoRelMatches.join("\n")}\n`;
  if (relMatch) highSignal += `\n${relMatch[0]}\n`;
  if (histMatch) highSignal += `\n${histMatch[0].slice(0, 3000)}\n`;
  if (bgMatch) highSignal += `\n${bgMatch[0].slice(0, 1500)}\n`;

  const trimmedHighSignal = highSignal.trim();
  if (trimmedHighSignal.length > 250) {
    if (trimmedHighSignal.length >= text.length * 0.3) {
      text = highSignal;
    } else if (text.length > maxChars) {
      // Selected sections are a small slice of a long page (prose usually lives
      // under other headings). Keep them first, then fill the remaining budget
      // with the cleaned page instead of discarding 80-95% of the source.
      const remainingBudget = Math.max(0, maxChars - trimmedHighSignal.length - 2);
      text = `${trimmedHighSignal}\n\n${text.trim().slice(0, remainingBudget)}`;
    }
    // Otherwise the full cleaned page fits within maxChars: keep it.
  }

  // Deduplicate newlines
  text = text.replace(/\n{3,}/g, "\n\n").trim();

  if (text.length > maxChars) {
    text = text.slice(0, maxChars);
  }
  return text;
}

/**
 * Guard against MediaWiki opensearch returning unrelated top hits on shared hub
 * wikis (e.g. "Hui-Su Lee" → "Marry My Husband" on webtoon.fandom.com). Only
 * accept a search result whose title plausibly matches the queried name/alias.
 */
export function isPlausibleCharacterPageTitle(title: string, query: string): boolean {
  const nTitle = normalizeTitleForMatch(title);
  const nQuery = normalizeTitleForMatch(query);
  if (!nTitle || !nQuery) {
    const rawTitle = (title || "").toLowerCase().trim();
    const rawQuery = (query || "").toLowerCase().trim();
    return Boolean(rawQuery) && (rawTitle === rawQuery || rawTitle.includes(rawQuery));
  }
  const tWords = nTitle.split(" ");
  const qWords = nQuery.split(" ");
  if (qWords.every((w) => tWords.includes(w))) return true;
  const qTokens = qWords.filter((t) => t.length > 2 && !MATCH_STOPWORDS.has(t));
  if (qTokens.length === 0) return false;
  const tTokens = tWords.filter((t) => t.length > 2 && !MATCH_STOPWORDS.has(t));
  if (tTokens.length === 0) return false;
  // A single shared common token (e.g. "Kim") is not enough; one side must
  // cover the other ("Credos" ↔ "Lord Credos", not "Kim Jang-Cheol" ↔ "Manager Kim").
  const qCovered = qTokens.every((q) => tTokens.some((t) => tokensMatch(q, t)));
  const tCovered = tTokens.every((t) => qTokens.some((q) => tokensMatch(q, t)));
  return qCovered || tCovered;
}

/**
 * Multi-tier intelligent wikitext fetcher:
 * 1. Try exact name
 * 2. Try each alias
 * 3. Try opensearch with character name
 * 4. Try opensearch with each alias
 * 5. If found, also attempt to fetch <Title>/Relationships or <Title>/Relationship subpage
 */
export async function fetchCharacterWikitextSmart(
  wikiSubdomain: string,
  name: string,
  aliases: string[] = [],
  seriesTitle = "",
): Promise<{ title: string; wikitext: string } | null> {
  let foundTitle: string | null = null;
  let mainText: string | null = null;
  const { pageTitle: hubPageTitle } = parseWikiTarget(wikiSubdomain);

  const safeFetch = async (title: string): Promise<string | null> => {
    if (hubPageTitle) return null;
    try {
      return await fetchWikitext(wikiSubdomain, title);
    } catch {
      return null;
    }
  };
  const safeSearch = async (q: string, limit: number): Promise<string[]> => {
    if (hubPageTitle) return [];
    try {
      return await searchPages(wikiSubdomain, q, limit);
    } catch {
      return [];
    }
  };

  // 1. Try exact name
  try {
    const text1 = await safeFetch(name);
    if (text1) {
      foundTitle = name;
      mainText = text1;
    }
  } catch {
    // ignore, fall through to other tiers
  }

  // 2. Try aliases
  if (!foundTitle) {
    for (const alias of aliases) {
      if (!alias.trim()) continue;
      const textAlias = await safeFetch(alias);
      if (textAlias) {
        foundTitle = alias;
        mainText = textAlias;
        break;
      }
    }
  }

  // 3. Try searchPages with name
  if (!foundTitle) {
    const searchCandidates = await safeSearch(name, 3);
    for (const title of searchCandidates) {
      if (!isPlausibleCharacterPageTitle(title, name)) continue;
      const textSearch = await safeFetch(title);
      if (textSearch) {
        foundTitle = title;
        mainText = textSearch;
        break;
      }
    }
  }

  // 4. Try searchPages with aliases
  if (!foundTitle) {
    for (const alias of aliases) {
      if (!alias.trim()) continue;
      const searchAlias = await safeSearch(alias, 3);
      for (const title of searchAlias) {
        if (
          !isPlausibleCharacterPageTitle(title, alias) &&
          !isPlausibleCharacterPageTitle(title, name)
        ) continue;
        const textSearch = await safeFetch(title);
        if (textSearch) {
          foundTitle = title;
          mainText = textSearch;
          break;
        }
      }
      if (foundTitle) break;
    }
  }

  // K2 (master plan 1.4/T1): a stub/partial wiki resolved for this series
  // (JoJo Part 5 page = 47 bytes) or a missing page falls back to the
  // franchise parent wiki before the caller synthesizes. Exact/alias only;
  // the parent's own search tiers are not repeated.
  // ponytail: parent map is config-only (JoJo); extend FRANCHISE_PARENT_WIKIS when another stub host is proven.
  const parentWiki = franchiseParentFor(wikiSubdomain);
  if (parentWiki && (!mainText || mainText.length <= 500)) {
    for (const title of [name, ...aliases].filter(Boolean)) {
      let text: string | null = null;
      try {
        text = await fetchWikitext(parentWiki, title);
      } catch {
        text = null;
      }
      if (text && text.length > (mainText?.length ?? 0)) {
        console.log(`[FALLBACK] ${seriesTitle || name}: ${parseWikiTarget(wikiSubdomain).subdomain} → ${parentWiki} (${text.length})`);
        return { title, wikitext: text };
      }
    }
  }

  if (!foundTitle || !mainText) {
    const { subdomain, pageTitle } = parseWikiTarget(wikiSubdomain);
    if (pageTitle) {
      try {
        const hubWt = await fetchWikitext(subdomain, pageTitle);
        if (hubWt) {
          const namesToTry = [name, ...aliases].filter(Boolean);
          for (const n of namesToTry) {
            const esc = n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            const sectionRegex = new RegExp(
              `={2,4}\\s*${esc}\\s*={2,4}\\s*\\n([\\s\\S]*?)(?=(?:\\n={2,4}[^=]+={2,4})|$)`,
              "i"
            );
            const match = hubWt.match(sectionRegex);
            if (match && match[1]?.trim()) {
              return {
                title: `${pageTitle}#${n}`,
                wikitext: match[1].trim(),
              };
            }
          }
        }
      } catch {
        // ignore
      }
    }
    return null;
  }

  mainText = await expandInfoboxTemplates(wikiSubdomain, mainText);

  // 5. Check for dedicated /Relationships or /Relationship subpages
  try {
    const relText1 = await fetchWikitext(wikiSubdomain, `${foundTitle}/Relationships`);
    if (relText1) {
      mainText += `\n\n== Dedicated Relationships Subpage ==\n${relText1}`;
    } else {
      const relText2 = await fetchWikitext(wikiSubdomain, `${foundTitle}/Relationship`);
      if (relText2) {
        mainText += `\n\n== Dedicated Relationships Subpage ==\n${relText2}`;
      }
    }
  } catch {
    // Non-fatal, keep mainText
  }

  return { title: foundTitle, wikitext: mainText };
}

export interface FandomCharacterSummary {
  name: string;
  imageUrl: string;
}

// ── Subpage / non-character title blocklist ─────────────────────────────
// Category listing pages ("Characters", "Main Characters") are themselves
// members of Category:Characters on many wikis (e.g. bastard-webtoon) and
// would be ingested as a fake character named "Characters".
const SKIP_TITLE_PATTERNS = [
  /\bcategory:/i,
  /\blist of\b/i,
  /\/gallery$/i,
  /\/image gallery$/i,
  /\/relationships$/i,
  /\/relationship$/i,
  /\/abilities$/i,
  /\/history$/i,
  /\/synopsis$/i,
  /\/quotes$/i,
  /\/trivia$/i,
  /^(main\s+)?characters?$/i,
  /^minor\s+characters?$/i,
  /^supporting\s+characters?$/i,
  /^chapters?$/i,
  /^episodes?$/i,
];

function isCharacterTitle(title: string): boolean {
  return !SKIP_TITLE_PATTERNS.some((re) => re.test(title));
}

/**
 * Extracts character names and images from multi-series hub wikitext pages.
 * Handles <gallery> links, Level 3/4 subsections, bullet lists, and synopsis mentions.
 */
export function extractCharactersFromWikitext(
  wikitext: string
): Array<{ name: string; imageUrl?: string }> {
  const characters: Array<{ name: string; imageUrl?: string }> = [];
  const seen = new Set<string>();

  function add(name: string, img = "") {
    if (!name) return;
    const clean = name.replace(/<[^>]*>/g, "").replace(/['\[\]]/g, "").trim();
    if (!clean || clean.length < 2 || clean.length > 60) return;
    const lower = clean.toLowerCase();
    const skip = [
      "characters", "main characters", "supporting characters", "minor characters",
      "villains", "antagonists", "summary", "synopsis", "episodes", "navigation",
      "external links", "references", "trivia", "gallery", "powers and abilities",
      "soldiers", "see also", "icon", "banner", "logo", "plot", "series", "notes",
      "overview", "story", "status", "webtoon", "manhwa", "manga", "novel", "author", "artist"
    ];
    if (skip.includes(lower)) return;
    if (seen.has(lower)) return;
    seen.add(lower);
    characters.push({ name: clean, imageUrl: img });
  }

  // 1. Character section isolation (stop at next == Section ==)
  const charSectionMatch = wikitext.match(
    /(?:^|\n)==\s*(?:Main\s+|Supporting\s+|Key\s+)?Characters?\s*==\s*\n([\s\S]*?)(?=(?:\n==(?!=)\s*[^=\n]+?\s*==)|$)/i
  );
  const sec = charSectionMatch ? charSectionMatch[1] : "";

  if (sec) {
    // Gallery links inside character section
    const galleryRegex = /<gallery[^>]*>([\s\S]*?)<\/gallery>/gi;
    let gMatch: RegExpExecArray | null;
    while ((gMatch = galleryRegex.exec(sec)) !== null) {
      const lines = gMatch[1].split("\n");
      for (const line of lines) {
        const parts = line.split("|").map((p) => p.trim());
        if (parts.length >= 2) {
          let charName = "";
          for (let i = 1; i < parts.length; i++) {
            const p = parts[i];
            if (p.startsWith("link=")) {
              charName = p.replace("link=", "").trim();
              break;
            } else if (p.startsWith("'''") || (!charName && !p.includes("="))) {
              charName = p.replace(/['\[\]]/g, "").trim();
            }
          }
          if (charName) add(charName);
        }
      }
    }

    // Subheadings === Name === or ==== Name ====
    const hRegex = /={3,4}\s*([^=\n]+?)\s*={3,4}/g;
    let h: RegExpExecArray | null;
    while ((h = hRegex.exec(sec)) !== null) {
      add(h[1]);
    }

    // Bullet points * [[Name]] or * '''Name''' or * Name:
    const bulletRegex = /\*\s*(?:\[\[(?:[^|\]]+\|)?([^\]]+)\]\]|'''([^']+)'''|([^\n:–—]+)[:–—])/g;
    let b: RegExpExecArray | null;
    while ((b = bulletRegex.exec(sec)) !== null) {
      const name = b[1] || b[2] || b[3];
      add(name);
    }
  } else {
    // If no character section, check for protagonist / hero mentions in synopsis
    const protoMatch = wikitext.match(
      /(?:sole survivor|protagonist|main character|hero|awakens)[^–—\n]*?[,:–—]\s*([A-Z][a-z]+(?:\s+[A-Z][a-z]+)+)/
    );
    if (protoMatch && protoMatch[1]) {
      add(protoMatch[1]);
    }
  }

  // Infobox image association if protagonist has no image
  const infoboxImgMatch = wikitext.match(/\|image\d*\s*=\s*([^|\n<>]+\.(?:jpg|jpeg|png|webp))/i);
  if (infoboxImgMatch && characters.length > 0 && !characters[0].imageUrl) {
    characters[0].imageUrl = "File:" + infoboxImgMatch[1].trim();
  }

  return characters;
}

/**
 * Discovers character list from a multi-series hub wiki page and its sub-categories.
 */
async function fetchHubWikiCharacters(
  subdomain: string,
  pageTitle: string,
  maxResults = 500
): Promise<FandomCharacterSummary[]> {
  const results: FandomCharacterSummary[] = [];
  const seen = new Set<string>();

  function add(name: string, imageUrl = "") {
    if (!name) return;
    const clean = name.replace(/['\[\]]/g, "").replace(/\s+/g, " ").trim();
    if (!isCharacterTitle(clean)) return;
    const lower = clean.toLowerCase();
    if (seen.has(lower)) return;
    seen.add(lower);
    results.push({ name: clean, imageUrl });
  }

  assertHubRosterCooldown();
  const cleanTitle = pageTitle.replace(/_/g, " ");
  // Hub pages often carry a parenthetical disambiguator
  // ("Becoming the Monarch (Novel)"); categories usually use the bare base.
  const baseTitle = cleanTitle.replace(/\s*\([^)]*\)\s*$/, "").trim();
  const rawCategoryCandidates = [
    `Category:${pageTitle}`,
    `Category:${cleanTitle}`,
    `Category:${pageTitle}_Characters`,
    `Category:${cleanTitle} Characters`,
    ...(baseTitle && baseTitle !== cleanTitle
      ? [
          `Category:${baseTitle}`,
          `Category:${baseTitle} Characters`,
          `Category:${baseTitle.replace(/ /g, "_")}_Characters`,
        ]
      : []),
  ];
  // MediaWiki treats underscores and spaces as equivalent, so keep one spelling
  // per normalized category title.
  const seenCategories = new Set<string>();
  const categoryCandidates = rawCategoryCandidates.filter((cat) => {
    const key = cat.trim().replace(/_/g, " ").replace(/\s+/g, " ").toLowerCase();
    if (seenCategories.has(key)) return false;
    seenCategories.add(key);
    return true;
  });

  for (const cat of categoryCandidates) {
    const beforeCount = results.length;
    assertHubRosterCooldown();
    try {
      const params = new URLSearchParams({
        action: "query",
        generator: "categorymembers",
        gcmtitle: cat,
        gcmlimit: "50",
        gcmnamespace: "0",
        prop: "pageimages",
        piprop: "original|thumbnail",
        pithumbsize: "600",
        format: "json",
      });
      const res = await fetch(`${apiUrl(subdomain)}?${params}`, {
        headers: FANDOM_API_HEADERS,
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok) {
        const transient = transientHubRosterError(res, `${subdomain}#${pageTitle} kandidat ${cat}`);
        if (transient) throw transient;
        console.warn(`[HubWiki] ${subdomain}#${pageTitle} kandidat ${cat}: HTTP ${res.status}`);
      } else {
        const data = await res.json();
        const pages = data.query?.pages || {};
        for (const pageId of Object.keys(pages)) {
          const p = pages[pageId];
          if (!p?.title) continue;
          const title = p.title.trim();
          if (!isCharacterTitle(title)) continue;
          if (
            title.toLowerCase() === cleanTitle.toLowerCase() ||
            title.toLowerCase() === pageTitle.toLowerCase()
          ) {
            continue;
          }
          const img = p.thumbnail?.source || p.original?.source || "";
          add(title, img && !isPlaceholderImageUrl(img) ? img : "");
        }
      }
    } catch (e) {
      if (e instanceof FandomTransientError) throw e;
      throw new FandomTransientError(
        `Fandom hub roster network error for ${subdomain}#${pageTitle} kandidat ${cat}: ${e instanceof Error ? e.message : String(e)}`,
        { cause: e },
      );
    }
    console.log(`[HubWiki] ${subdomain}#${pageTitle} kandidat ${cat}: +${results.length - beforeCount} (total ${results.length})`);
  }

  try {
    assertHubRosterCooldown();
    const wt = await fetchWikitext(subdomain, pageTitle, { throwOnTransient: true });
    if (wt) {
      const extracted = extractCharactersFromWikitext(wt);
      for (const c of extracted) {
        add(c.name, c.imageUrl);
      }
      console.log(`[HubWiki] ${subdomain}#${pageTitle} wikitext halaman seri: +${extracted.length} kandidat (total ${results.length})`);
    } else {
      console.log(`[HubWiki] ${subdomain}#${pageTitle} wikitext halaman seri: kosong/tidak ditemukan`);
    }
  } catch (e) {
    if (e instanceof FandomTransientError) throw e;
  }

  // Resolve images for extracted characters in parallel (bounded batches).
  // Each resolveWikiFileUrl / fetchCharacterImage is a network round trip;
  // awaiting them serially multiplies cost by the roster size (~35).
  const IMG_CONCURRENCY = 6;
  for (let i = 0; i < results.length; i += IMG_CONCURRENCY) {
    const batch = results.slice(i, i + IMG_CONCURRENCY);
    const settled = await Promise.allSettled(
      batch.map(async (c) => {
        if (c.imageUrl && c.imageUrl.startsWith("File:")) {
          const direct = await resolveWikiFileUrl(subdomain, c.imageUrl, { throwOnTransient: true });
          c.imageUrl = direct ?? "";
        } else if (!c.imageUrl) {
          const img = await fetchCharacterImage(`${subdomain}#${pageTitle}`, c.name, [], { throwOnTransient: true });
          if (img) c.imageUrl = img;
        }
      })
    );
    for (const r of settled) {
      if (r.status === "rejected" && r.reason instanceof FandomTransientError) throw r.reason;
    }
  }

  return results.slice(0, maxResults);
}

/**
 * Discovers character list directly from Fandom Wiki Category:Characters with live portraits.
 */
export async function fetchFandomCategoryCharacters(
  wikiSubdomain: string,
  limit = 25
): Promise<FandomCharacterSummary[]> {
  return fetchFandomCategoryCharactersPaginated(wikiSubdomain, limit);
}

/**
 * Fully-paginated Fandom category member fetch with fallback categories.
 * Loops via gcmcontinue until all pages are retrieved, filters subpages/non-characters.
 */
export async function fetchFandomCategoryCharactersPaginated(
  wikiSubdomain: string,
  maxResults = 500,
): Promise<FandomCharacterSummary[]> {
  const cacheKey = `fandom:category-paginated:${wikiSubdomain}:${maxResults}`;
  const cached = cacheGet<FandomCharacterSummary[]>(cacheKey);
  if (cached) return cached;

  const { subdomain, pageTitle } = parseWikiTarget(wikiSubdomain);
  if (!subdomain) return [];

  // Bare multi-series / hub target (no #Page): the general Characters category
  // is every series' cast mixed. Return [] instead of importing a phantom
  // roster into an unrelated series (plan K5/F2 + webtoon probe 4.1).
  // A hub#Page target IS series-scoped — fall through to fetchHubWikiCharacters.
  if (!pageTitle && (isMultiSeriesWiki(subdomain) || isHubWiki(subdomain))) {
    console.warn(
      `[CAST-BLOCK] ${subdomain}: host multi-seri/hub tanpa #Page — kategori karakter umum dilewati.`,
    );
    return [];
  }

  // Hub wiki mode: extract from series categories and wikitext.
  // ponytail: no fallback to the hub's general Character category below —
  // that bucket mixes every series on the hub (probe 4.1: same roster for
  // unrelated titles). Empty hub result means "no roster found", return [].
  if (pageTitle) {
    const hubResults = await fetchHubWikiCharacters(subdomain, pageTitle, maxResults);
    if (hubResults.length > 0) {
      cacheSet(cacheKey, hubResults, FANDOM_CACHE_TTL);
    }
    return hubResults;
  }

  // Dedicated wiki mode
  const categoryTitles = [
    "Category:Characters",
    "Category:Character",
    "Category:Main Characters",
  ];

  for (const categoryTitle of categoryTitles) {
    const results: FandomCharacterSummary[] = [];
    const seen = new Set<string>();
    let gcmcontinue: string | undefined;
    assertHubRosterCooldown();

    try {
      do {
        const params = new URLSearchParams({
          action: "query",
          generator: "categorymembers",
          gcmtitle: categoryTitle,
          gcmlimit: "50", // MediaWiki max per batch
          gcmnamespace: "0",
          prop: "pageimages",
          piprop: "original|thumbnail",
          pithumbsize: "600",
          format: "json",
        });
        if (gcmcontinue) params.set("gcmcontinue", gcmcontinue);

        const res = await fetch(`${apiUrl(subdomain)}?${params}`, {
          headers: FANDOM_API_HEADERS,
          signal: AbortSignal.timeout(20000),
        });
        if (!res.ok) {
          const transient = transientHubRosterError(res, `${subdomain} ${categoryTitle}`);
          if (transient) throw transient;
          // Non-transient 4xx (404/403): try the next category.
          console.warn(`[Fandom] ${subdomain} ${categoryTitle}: HTTP ${res.status}`);
          break;
        }

        const data = await res.json();
        const pages = data.query?.pages || {};

        for (const pageId of Object.keys(pages)) {
          const page = pages[pageId];
          if (!page?.title) continue;
          const title = page.title.trim();
          if (!isCharacterTitle(title)) continue;
          if (seen.has(title.toLowerCase())) continue;
          seen.add(title.toLowerCase());

          const rawImg = page.thumbnail?.source || page.original?.source || "";
          results.push({
            name: title,
            imageUrl: rawImg && !isPlaceholderImageUrl(rawImg) ? rawImg : "",
          });
        }

        gcmcontinue = data.continue?.gcmcontinue;
      } while (gcmcontinue && results.length < maxResults);

      // If we got results from this category, cache and return
      if (results.length > 0) {
        const trimmed = results.slice(0, maxResults);
        cacheSet(cacheKey, trimmed, FANDOM_CACHE_TTL);
        return trimmed;
      }
    } catch (e) {
      // Transient failures propagate so callers keep the existing roster
      // instead of treating a partial category page as the full cast.
      if (e instanceof FandomTransientError) throw e;
      throw new FandomTransientError(
        `Fandom network error fetching ${subdomain} ${categoryTitle}: ${e instanceof Error ? e.message : String(e)}`,
        { cause: e },
      );
    }
  }

  return [];
}

// ── Character debut chapter ─────────────────────────────────────────────

/**
 * Wikis whose series restart the chapter count each season/volume while the
 * catalog keeps one continuous total. Index = season - 1; value = chapters
 * published before that season starts, so `Vol.3 Chapter 235` in Tower of God
 * maps to 417 + 235 = 652 (matching totalChapters).
 */
const SEASON_CHAPTER_OFFSETS: Record<string, number[]> = {
  towerofgod: [0, 79, 417],
};

/** Season/volume prefix before a chapter reference ("Vol.3 Chapter 235"). */
export function parseSeasonChapterRef(raw: string): { season: number; chapter: number } | null {
  const m = /(?:vol(?:ume)?\.?\s*(\d{1,2})|season\s*(\d{1,2}))[\s\S]{0,16}?(?:chapters?|ch\.?|episodes?|ep\.?)\s*(\d{1,4})/i.exec(
    raw,
  );
  if (!m) return null;
  const season = Number(m[1] ?? m[2]);
  const chapter = Number(m[3]);
  if (!Number.isInteger(season) || !Number.isInteger(chapter)) return null;
  return { season, chapter };
}

/** Map a season-scoped chapter to the catalog's continuous numbering. */
function resolveSeasonChapter(
  subdomain: string | null | undefined,
  context: string,
  chapter: number,
): number {
  const offsets = subdomain ? SEASON_CHAPTER_OFFSETS[subdomain.toLowerCase()] : undefined;
  if (!offsets) return chapter;
  const ref = parseSeasonChapterRef(context);
  if (!ref || ref.season < 1 || ref.season > offsets.length) return chapter;
  return offsets[ref.season - 1] + chapter;
}

/** Continuous chapter for a season-prefixed reference, or null. */
function seasonChapter(subdomain: string | null | undefined, raw: string): number | null {
  const offsets = subdomain ? SEASON_CHAPTER_OFFSETS[subdomain.toLowerCase()] : undefined;
  if (!offsets) return null;
  const ref = parseSeasonChapterRef(raw);
  if (!ref || ref.season < 1 || ref.season > offsets.length) return null;
  return offsets[ref.season - 1] + ref.chapter;
}

/** Infobox fields that state where a character first appears in the comic. */
const DEBUT_CHAPTER_FIELDS = new Set([
  "manhwa",
  "manga",
  "webtoon",
  "toon",
  "chapter",
  "debut",
  "first_appearance",
  "firstappearance",
  "first_chapter",
  "manga_debut",
  "manhwa_debut",
  "webtoon_debut",
  "appearance",
]);

/** Secondary fallback only when no comic debut field exists. */
const DEBUT_EPISODE_FIELDS = new Set([
  "first_episode",
  "episode",
]);

function extractEarliestDebutNumber(
  key: string,
  value: string,
  allowBare: boolean,
  subdomain?: string | null,
): number | null {
  const segments = value.split(/\r?\n|<br\s*\/?>/i).map((s) => s.trim()).filter(Boolean);
  const isComicSeg = (s: string) => /\{\{\s*(?:WB|WT|MG|MH|Comic|Webtoon|Manhwa|Manga)\s*\}\}|\(\s*(?:Webtoon|Manhwa|Manga|Comic)\s*\)|\b(?:Webtoon|Manhwa|Manga)\s*:/i.test(s);
  const isAnimeSeg = (s: string) => /\{\{\s*(?:AN|Anime)\s*\}\}|\(\s*Anime\s*\)|\bAnime\s*:/i.test(s);
  const isNovelSeg = (s: string) => /\{\{\s*(?:NV|LN|Novel)\s*\}\}|\(\s*(?:Web\s*)?(?:Light\s*)?Novel\s*\)|\bNovel\s*:/i.test(s);

  const nonAnime = segments.filter((s) => !isAnimeSeg(s));
  const comicSegs = nonAnime.filter(isComicSeg);
  const nonNovelSegs = nonAnime.filter((s) => !isNovelSeg(s));
  const pool = comicSegs.length > 0 ? comicSegs : nonNovelSegs.length > 0 ? nonNovelSegs : nonAnime.length > 0 ? nonAnime : segments;
  const scoped = pool.join("\n");

  const scan = (pattern: RegExp): number | null => {
    let best: number | null = null;
    for (const m of scoped.matchAll(pattern)) {
      const start = m.index ?? 0;
      // Season prefix may sit just before the chapter tag.
      const ctx = scoped.slice(Math.max(0, start - 24), start + m[0].length);
      const seasonRef = parseSeasonChapterRef(ctx);
      const n = seasonRef
        ? resolveSeasonChapter(subdomain, ctx, seasonRef.chapter)
        : Number(m[1] ?? m[2] ?? m[3]);
      if (Number.isInteger(n) && n >= 1) best = best === null ? n : Math.min(best, n);
    }
    return best;
  };

  // Prefer explicit Chapter/Ch. tags over Episode/Ep. tags within the same field.
  let best = scan(/\b(?:chapters?|ch\.?)\s*[_|:#\s]*\s*(\d{1,4})\b/gi);
  if (best === null) best = scan(/\b(?:episodes?|ep\.?)\s*[_|:#\s]*\s*(\d{1,4})\b/gi);
  if (best === null && allowBare) {
    const bare = scoped.replace(/<[^>]*>/g, "").match(/^\s*(?:\[\[[^|\]]*\|)?\s*(\d{1,4})\b/);
    if (bare) {
      const n = Number(bare[1]);
      if (n >= 1) best = n;
    }
  }
  return best;
}

/**
 * Pull the earliest "Chapter N"/"Episode N" reference out of an infobox.
 *
 * Only debut-labelled fields are read. Free-scanning body prose would turn
 * "(As of Episode 66)" in an occupation row into a fake debut chapter.
 */
export function parseDebutFromWikitext(wikitext: string, subdomain?: string | null): number | null {
  const normalize = (s: string) => s.trim().toLowerCase().replace(/[\s_-]+/g, "_");
  // Some infoboxes keep several params on one physical line
  // (`|affiliations = X|first_appearance = [[...`); break before any
  // `|name =` boundary so per-field parsing sees each param.
  const fields = wikitext
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\|(?=\s*[A-Za-z][A-Za-z0-9_()\- ]{0,28}=)/g, "\n|")
    .split(/\r?\n(?=\s*\||\s*}}|\s*==)/);

  let bestChapter: number | null = null;
  let bestEpisode: number | null = null;
  for (const rawLine of fields) {
    const line = rawLine.trim();
    if (!line.startsWith("|")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = normalize(line.slice(1, eq));
    const value = line.slice(eq + 1).split(/\n\s*}}/)[0];

    if (DEBUT_CHAPTER_FIELDS.has(key)) {
      const n = extractEarliestDebutNumber(key, value, key === "debut" || key === "chapter" || key === "manhwa" || key === "manga" || key === "webtoon", subdomain);
      if (n !== null) bestChapter = bestChapter === null ? n : Math.min(bestChapter, n);
    } else if (DEBUT_EPISODE_FIELDS.has(key)) {
      const n = extractEarliestDebutNumber(key, value, true, subdomain);
      if (n !== null) bestEpisode = bestEpisode === null ? n : Math.min(bestEpisode, n);
    }
  }
  return bestChapter ?? bestEpisode;
}

/** Infobox fields that state where a character last appears in the comic. */
const LAST_APPEARANCE_FIELDS = new Set([
  "last_appearance",
  "lastappearance",
  "last_chapter",
  "lastchapter",
  "final_appearance",
]);

/**
 * Pull the latest comic chapter reference out of `|last_appearance = ...`.
 * Same field splitting and anime/novel scoping as the debut parser, but takes
 * the maximum rather than the minimum (a multi-work field's last entry).
 */
export function parseLastAppearanceFromWikitext(
  wikitext: string,
  subdomain?: string | null,
): number | null {
  const normalize = (s: string) => s.trim().toLowerCase().replace(/[\s_-]+/g, "_");
  const fields = wikitext
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\|(?=\s*[A-Za-z][A-Za-z0-9_()\- ]{0,28}=)/g, "\n|")
    .split(/\r?\n(?=\s*\||\s*}}|\s*==)/);

  let bestChapter: number | null = null;
  for (const rawLine of fields) {
    const line = rawLine.trim();
    if (!line.startsWith("|")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = normalize(line.slice(1, eq));
    const value = line.slice(eq + 1).split(/\n\s*}}/)[0];

    if (LAST_APPEARANCE_FIELDS.has(key)) {
      const n = extractEarliestDebutNumber(key, value, false, subdomain);
      if (n !== null) bestChapter = bestChapter === null ? n : Math.max(bestChapter, n);
    }
  }
  return bestChapter;
}

// ---------------------------------------------------------------------------
// Deterministic infobox relation parsing (no LLM, no tokens)
// ---------------------------------------------------------------------------

/**
 * Infobox fields that name other characters, with the relation type the field
 * implies when the value itself carries no descriptor.
 * e.g. `|relatives = [[Giselle]]` → Relative, `|spouse = [[Ezra]]` → Spouse.
 */
const RELATION_FIELDS: Record<string, string> = {
  relatives: "Relative",
  relative: "Relative",
  family: "Relative",
  family_member: "Relative",
  family_members: "Relative",
  spouse: "Spouse",
  husband: "Husband",
  wife: "Wife",
  friends: "Friend",
  friend: "Friend",
  allies: "Ally",
  ally: "Ally",
  enemies: "Enemy",
  enemy: "Enemy",
  rivals: "Rival",
  rival: "Rival",
  lover: "Love Interest",
  partner: "Partner",
  partners: "Partner",
  master: "Master",
  disciple: "Disciple",
  disciples: "Disciple",
  teacher: "Teacher",
  student: "Student",
  students: "Student",
};

/** Descriptor words that refine the field default ("[[X]] (father)" → Father). */
const RELATION_DESCRIPTORS: Record<string, string> = {
  father: "Father",
  mother: "Mother",
  parent: "Parent",
  son: "Son",
  daughter: "Daughter",
  brother: "Brother",
  sister: "Sister",
  sibling: "Sibling",
  twin: "Twin",
  cousin: "Cousin",
  uncle: "Uncle",
  aunt: "Aunt",
  nephew: "Nephew",
  niece: "Niece",
  grandfather: "Grandfather",
  grandmother: "Grandmother",
  husband: "Husband",
  wife: "Wife",
  spouse: "Spouse",
  fiance: "Fiancé",
  fiancee: "Fiancée",
  boyfriend: "Boyfriend",
  girlfriend: "Girlfriend",
  friend: "Friend",
  "best friend": "Best Friend",
  ally: "Ally",
  companion: "Companion",
  enemy: "Enemy",
  rival: "Rival",
  nemesis: "Nemesis",
  master: "Master",
  disciple: "Disciple",
  student: "Student",
  teacher: "Teacher",
  sensei: "Teacher",
};

export interface WikiRelation {
  targetName: string;
  relationType: string;
  isSensitive: boolean;
}

function stripMarkup(s: string): string {
  return s
    .replace(/\[\[(?:[^|\]]*\|)?([^\]]+)\]\]/g, "$1")
    .replace(/<\/?[a-z][^>]*>/gi, "")
    .replace(/\[https?:\/\/\S+\s+([^\]]+)\]/gi, "$1")
    .replace(/'/g, "")
    .trim();
}

/**
 * Parse character-to-character relations straight from a Fandom infobox.
 * Deterministic and free: no LLM call. Only `[[wikilink]]` targets are taken,
 * so plain prose is ignored — a link means the wiki has a page for that
 * character, which is exactly the signal needed to resolve a node.
 */
export function parseInfoboxRelations(wikitext: string): WikiRelation[] {
  const out: WikiRelation[] = [];
  const seen = new Set<string>();

  const fields = wikitext
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\|(?=\s*[A-Za-z][A-Za-z0-9_()\- ]{0,28}=)/g, "\n|")
    .split(/\r?\n(?=\s*\||\s*}}|\s*==)/);
  for (const rawLine of fields) {
    const line = rawLine.trim();
    if (!line.startsWith("|")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;

    const key = line
      .slice(1, eq)
      .trim()
      .toLowerCase()
      .replace(/\(s\)/g, "s")
      .replace(/[\s_-]+/g, "_");
    const defaultType = RELATION_FIELDS[key];
    if (!defaultType) continue;

    const value = line.slice(eq + 1).split(/\n\s*}}/)[0];
    // Multiple targets in one field are separated by <br>, semicolons or
    // newlines; split before extracting links so per-target descriptors work.
    const entries = value.split(/<br\s*\/?>|;\s|<\/p>|\r?\n/i);

    for (const entry of entries) {
      const links = [...entry.matchAll(/\[\[(?:[^|\]]*\|)?([^\]]+)\]\]/g)].map((m) =>
        m[1].trim()
      );
      if (links.length === 0) continue;

      const descriptorText = stripMarkup(entry).replace(/\s+/g, " ");
      let descriptor: string | null = null;
      const lowered = descriptorText.toLowerCase();
      for (const [word, label] of Object.entries(RELATION_DESCRIPTORS)) {
        if (new RegExp(`\\b${word}\\b`, "i").test(lowered)) {
          descriptor = label;
          break;
        }
      }

      for (const target of links) {
        const clean = target.replace(/\(.*?\)/, "").trim();
        if (!clean) continue;
        const dedupeKey = `${clean.toLowerCase()}|${descriptor ?? defaultType}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        out.push({ targetName: clean, relationType: descriptor ?? defaultType, isSensitive: false });
      }
    }
  }

  return out;
}

/**
 * Look up a character's real debut chapter from its Fandom infobox.
 * Tries the canonical name then aliases; returns null when no page states one.
 */
export async function fetchCharacterDebutChapter(
  wikiSubdomain: string,
  name: string,
  aliases: string[] = [],
): Promise<number | null> {
  return (await fetchCharacterTimeline(wikiSubdomain, name, aliases)).debut;
}

export interface WikiCharacterTimeline {
  debut: number | null;
  lastAppearance: number | null;
}

/**
 * Read a rendered infobox "First/Last Appearance" cell from `action=parse`
 * HTML. Many wikis compute these values with a template that scans every
 * chapter page, so the rendered cell is more accurate than the raw parameter
 * (e.g. Tower of God's `|last_appearance` param is stale while the rendered
 * cell reflects the true latest chapter).
 */
export function parseRenderedAppearance(
  html: string,
  which: "first" | "last",
  subdomain?: string | null,
): number | null {
  const key = which === "first" ? "first_appearance" : "last_appearance";
  const cell = new RegExp(
    `data-source="${key}"[\\s\\S]*?<div class="pi-data-value[^"]*">([\\s\\S]*?)</div>`,
    "i",
  ).exec(html);
  const label = new RegExp(
    `${which === "first" ? "First" : "Last"} Appearance[\\s\\S]{0,200}?Chapter\\s*(\\d{1,4})`,
    "i",
  ).exec(html.replace(/<[^>]+>/g, " "));
  const raw = cell
    ? cell[1].replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/g, " ")
    : label
      ? `Chapter ${label[1]}`
      : "";

  const resolved = seasonChapter(subdomain, raw);
  if (resolved !== null) return resolved;

  const nums = [...raw.matchAll(/(?:chapters?|ch\.?)\s*(\d{1,4})\b/gi)]
    .map((m) => Number(m[1]))
    .filter((n) => Number.isInteger(n) && n >= 1);
  if (nums.length === 0) return null;
  return which === "first" ? Math.min(...nums) : Math.max(...nums);
}

/** Rendered infobox HTML (section 0 only) for one page, via action=parse. */
async function fetchRenderedInfobox(
  subdomain: string,
  pageTitle: string,
): Promise<string | null> {
  const params = new URLSearchParams({
    action: "parse",
    page: pageTitle,
    prop: "text",
    section: "0",
    format: "json",
    formatversion: "2",
  });
  try {
    const res = await fetch(`${apiUrl(subdomain)}?${params}`, {
      headers: FANDOM_API_HEADERS,
      // No signal here previously: a hung wiki response stalled the caller
      // (and the lore sync's advisory lock) forever.
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { parse?: { text?: string } };
    return json.parse?.text ?? null;
  } catch {
    return null;
  }
}

/**
 * Debut + last-appearance chapters for one character. The rendered infobox is
 * tried first (authoritative when a template computes the values), then the
 * raw wikitext parameters. Cached per character to keep Fandom requests down.
 */
export async function fetchCharacterTimeline(
  wikiSubdomain: string,
  name: string,
  aliases: string[] = [],
): Promise<WikiCharacterTimeline> {
  const { subdomain } = parseWikiTarget(wikiSubdomain);
  if (!subdomain) return { debut: null, lastAppearance: null };

  const cacheKey = `fandom:debut:${subdomain}:${name.toLowerCase()}`;
  const cached = cacheGet<WikiCharacterTimeline>(cacheKey);
  if (cached) return cached;

  const candidates = Array.from(new Set([name, ...aliases].filter(Boolean)));
  for (const title of candidates) {
    const raw = await fetchWikitext(subdomain, title);
    if (!raw) continue;
    const rendered = await fetchRenderedInfobox(subdomain, title);
    const wt = await expandInfoboxTemplates(subdomain, raw);
    const debut =
      (rendered ? parseRenderedAppearance(rendered, "first", subdomain) : null) ??
      parseDebutFromWikitext(wt);
    const lastAppearance =
      (rendered ? parseRenderedAppearance(rendered, "last", subdomain) : null) ??
      parseLastAppearanceFromWikitext(wt, subdomain);
    if (debut !== null || lastAppearance !== null) {
      const timeline = { debut, lastAppearance };
      cacheSet(cacheKey, timeline, FANDOM_CACHE_TTL);
      return timeline;
    }
  }
  // Negative result: cache it too, otherwise every sync loop retries the same
  // wikitext fetches for characters that have no page (or no dated fields).
  const empty = { debut: null, lastAppearance: null };
  cacheSet(cacheKey, empty, FANDOM_CACHE_TTL);
  return empty;
}

