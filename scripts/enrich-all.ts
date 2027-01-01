/**
 * Comprehensive Enrichment Pipeline Script.
 * Fetches real character & lore data using:
 *  1. AniList GraphQL API (full cast, roles, high-res images, aliases)
 *  2. Fandom MediaWiki API (smart wikitext retrieval + /Relationships subpages)
 *  3. Gemini 3.6 API (structured extraction: multi-phase descriptions, statuses, exact lore relationships, factions)
 *  4. Name Resolution & Direct Publishing to PostgreSQL.
 *
 * Usage:
 *  npx tsx -r dotenv/config scripts/enrich-all.ts [--mediaId=<id>] [--series=<slug>] [--resume] [--only-missing-lore] [--retry-no-info] [--retry-empty] [--max-llm-calls=N] [--rewrite]
 */

import fs from "node:fs";
import path from "node:path";
import { prisma } from "../src/lib/prisma";
import { fetchMediaDetail } from "../src/lib/anilist";
import { fetchCharacterWikitextSmart, cleanWikitextForLLM, parseDebutFromWikitext, parseLastAppearanceFromWikitext, fetchCharacterImage, formatWikiHost, isMultiSeriesWiki, isHubWiki, isPrefixOnlyCandidate } from "../src/lib/fandom";
import { isBrokenImageUrl } from "../src/lib/auto-sync";
import { fetchAltCharacterText, fetchAltCharacterRoster } from "../src/lib/alt-sources";
import { parseCharacterWikitext, parsePromptWithProviders, type GeminiParsedCharacter, getLlmRequestAttempts, resetLlmRequestAttempts, setLlmAttemptLimit, getLlmTimeouts, resetLlmTimeouts, getNetworkFailures, getConsecutiveNetworkFailures, resetNetworkFailures, isNetworkAbortError } from "../src/lib/gemini";
import { getAiProviders } from "../src/lib/ai-config";
import dns from "node:dns/promises";
import {
  resolveCharacterMatch,
  EXACT_TIER_RULES,
  buildIdentityEntries,
  findForeignDescriptionOwner,
} from "../src/lib/name-resolution";
import { normalizeName } from "../src/lib/name-dedupe";
import { acquireSyncLock, SYNC_LOCKS } from "../src/lib/sync-lock";
import { recordProvenance, type ProvenanceSource } from "../src/lib/provenance";
import { validateTemporalBounds } from "../src/lib/temporal";
import { FACTION_COLORS, hashString, buildSeriesConfigs, type SeriesMapping } from "./series-config";

/** Master plan 1.5/T12: legacy template stubs ("X is a character featured
 *  in <Series>.") are NOT lore. Characters/media whose descriptions are all
 *  templates re-enter the candidate set; the rows themselves are kept. */
export const TEMPLATE_DESC_MARKER = "is a character featured in";
export const isTemplateDescription = (t: string) => /is a character featured in/i.test(t);
/** Prisma filter fragment matching REAL (non-template) descriptions. */
const realDescWhere = {
  NOT: { text: { contains: TEMPLATE_DESC_MARKER, mode: "insensitive" as const } },
};

/** Coverage counts on the master plan 1.5 basis (real descriptions only),
 *  for the one-line [BATCH-SUMMARY] before/after delta. */
async function realCoverageCounts(): Promise<{ chars: number; media: number }> {
  const chars = await prisma.character.count({
    where: { descriptions: { some: { ...realDescWhere } } },
  });
  const mediaGroups = await prisma.character.groupBy({
    by: ["mediaId"],
    where: { descriptions: { some: { ...realDescWhere } } },
  });
  return { chars, media: mediaGroups.length };
}

/** K4 (resolver-contamination plan F7): media whose whole candidate set
 *  produced zero descriptions are persisted here and skipped by later
 *  --only-missing-lore runs (deleting a line / the file re-enables retry). */
const ATTEMPTED_EMPTY_FILE = path.resolve(process.cwd(), ".enrich-attempted-empty.json");

export function loadAttemptedEmpty(): Set<number> {
  try {
    const raw = JSON.parse(fs.readFileSync(ATTEMPTED_EMPTY_FILE, "utf8")) as number[];
    return new Set(Array.isArray(raw) ? raw.filter((n) => Number.isInteger(n)) : []);
  } catch {
    return new Set();
  }
}

export function markAttemptedEmpty(anilistId: number): void {
  const set = loadAttemptedEmpty();
  if (set.has(anilistId)) return;
  set.add(anilistId);
  fs.writeFileSync(ATTEMPTED_EMPTY_FILE, JSON.stringify([...set].sort((a, b) => a - b), null, 2));
}

export function clearAttemptedEmpty(anilistId: number): void {
  const set = loadAttemptedEmpty();
  if (!set.delete(anilistId)) return;
  fs.writeFileSync(ATTEMPTED_EMPTY_FILE, JSON.stringify([...set].sort((a, b) => a - b), null, 2));
}

/** P1.10: no-info is a character-level marker, not a fake description. */
const NO_INFO_FILE = path.resolve(process.cwd(), ".enrich-no-info.json");
function noInfoKey(anilistId: number, name: string): string { return `${anilistId}::${name.trim().toLowerCase()}`; }
function loadNoInfo(): Set<string> {
  try { return new Set(JSON.parse(fs.readFileSync(NO_INFO_FILE, "utf8")) as string[]); } catch { return new Set(); }
}
function markNoInfo(anilistId: number, name: string): void {
  const set = loadNoInfo();
  set.add(noInfoKey(anilistId, name));
  fs.writeFileSync(NO_INFO_FILE, JSON.stringify([...set].sort(), null, 2));
  console.log(`[NO-INFO] ${name} ditandai; dilewati run berikutnya.`);
}
function clearNoInfo(anilistId: number, name: string): void {
  const set = loadNoInfo();
  if (!set.delete(noInfoKey(anilistId, name))) return;
  fs.writeFileSync(NO_INFO_FILE, JSON.stringify([...set].sort(), null, 2));
}



/**
 * Fallback synthesizer using Gemini or Groq (openai/gpt-oss-120b) for characters whose Fandom wikitext is missing.
 */
async function synthesizeLoreViaGemini(
  characterName: string,
  seriesTitle: string,
  totalChapters: number,
  allKnownCharacters: string[]
): Promise<GeminiParsedCharacter> {
  const prompt = `You are an expert anime/manga/manhwa lore archivist.
Provide accurate, lore-grounded structured character data for:
Character: "${characterName}" from the series "${seriesTitle}" (Total chapters: ${totalChapters}).
Other major characters in this series include: ${allKnownCharacters.join(", ")}.

CRITICAL RULES:
- Every description must be ABOUT "${characterName}" ONLY. NEVER copy or paraphrase another character's description.
- NEVER narrate the source of your knowledge or summarize a volume/chapter/arc instead of the character. If you do not know who "${characterName}" is in "${seriesTitle}", return an empty JSON object {} instead of inventing another character's lore.

EXTRACTION GUIDELINES (be generous, not minimal):
- Extract everything you genuinely know about this character. Under-extraction is worse than having slightly imperfect bounds; more relationships and description phases are always preferred when they are real.
- When exact chapter numbers are unknown, estimate from story arcs and pacing. Approximate chapter numbers are acceptable and far better than omitting a real relationship, status, or description.
- Every relationship the character canonically has with another named character in this series belongs in "relationships" — do not drop one just because it is minor or brief.
- Use the full chapter range 1-${totalChapters}. Spread phases and relationships across the arcs where they actually apply.

REQUIREMENTS:
1. Provide 3 to 6 chronological story description phases across chapter arcs (validUntil is exclusive).
2. Provide statuses across chapter arcs (Alive, Deceased, MIA, Imprisoned).
3. Provide 2 to 6 specific, lore-accurate relationships with other characters from the series ("Enemy", "Partner", "Rival", "Love Interest", "Husband / Wife", "Friend", "Master / Disciple", "Father / Son", "Mother / Son", "Brother / Sister", "Allies", "Contractor", "Guild Member", "Subordinate", "Superior"). NEVER use "Connected".
4. Provide known factions/guilds with validFrom/validUntil.
5. Return ONLY a JSON object matching this schema (no markdown fences):
{
  "introducedAtChapter": <number>,
  "descriptions": [{ "text": "<string>", "validFrom": <number>, "validUntil": <number|null>, "isSensitive": <boolean> }],
  "statuses": [{ "status": "<string>", "validFrom": <number>, "validUntil": <number|null>, "isSensitive": <boolean> }],
  "relationships": [{ "targetName": "<string>", "relationType": "<string>", "validFrom": <number>, "validUntil": <number|null>, "isSensitive": <boolean> }],
  "factions": [{ "factionName": "<string>", "validFrom": <number>, "validUntil": <number|null>, "isSensitive": <boolean> }]
}`;
  // Provider chain from /admin/settings (DB) — same dispatcher as wikitext
  // parsing; env vars are only the no-DB-row fallback inside ai-config.
  try {
    return await parsePromptWithProviders(
      "You are an expert anime/manga lore archivist. Output valid JSON matching the schema.",
      prompt,
      totalChapters,
      characterName,
    );
  } catch (err) {
    if (isNetworkAbortError(err)) throw err;
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Semua provider LLM gagal untuk sintesis ${characterName}: ${msg}`);
  }
}

/**
 * Enrich a single media series.
 */
export interface EnrichOptions {
  /** Limit used when a series has no curated mainCharacters override. */
  limit?: string;
  /** Skip characters that already have descriptions (backlog runs, plan Fase 2). */
  resume?: boolean;
  /** Followup C1: only media with characters but zero descriptions (breadth). */
  onlyMissingLore?: boolean;
  /** Hard cap on LLM calls in this run; 0/undefined = unlimited. */
  maxLlmCalls?: number;
  /** Hard cap on real provider/model requests in this run (plan 2.1). */
  maxLlmAttempts?: number;
  /** Shared mutable budget across ALL series in a run (Blocker 1): `main()`
   *  creates one object and passes it per series, so the cap bounds the whole
   *  run — not budget×series. `exhausted` lets callers stop between series. */
  budget?: LlmBudget;
  /** Allow replacing existing descriptions/statuses (integrity plan 2.1).
   *  Default: append-only — existing rows are never deleted. */
  rewrite?: boolean;
  /** Retry characters previously marked [NO-INFO] (ignore the marker filter). */
  retryNoInfo?: boolean;
  /** Optional log sink (admin web run captures pipeline output). */
  log?: (message: string) => void;
  /** Called when a character starts processing (admin progress UI). */
  onCharacter?: (name: string) => void;
  /** Cooperative cancellation, checked between characters. */
  isCancelled?: () => boolean;
}

export interface LlmBudget {
  calls: number;
  /** Real provider/model requests tallied from gemini.ts counter (plan 2.1). */
  attempts?: number;
  exhausted: boolean;
}

/**
 * Consume one LLM call from a shared budget. Returns true when the cap is
 * already reached (and marks the budget exhausted so later series stop too).
 * `maxLlmCalls === undefined` = unlimited; `0` = real zero budget.
 */
export function consumeBudget(budget: LlmBudget, maxLlmCalls?: number): boolean {
  if (maxLlmCalls !== undefined && budget.calls >= maxLlmCalls) {
    budget.exhausted = true;
    return true;
  }
  budget.calls++;
  return false;
}

export async function enrichMedia(config: SeriesMapping, options: EnrichOptions = {}) {
  const log = options.log ?? ((msg: string) => console.log(msg));
  const warn = options.log ?? ((msg: string) => console.warn(msg));
  const logError = options.log ?? ((msg: string) => console.error(msg));
  const budget = options.budget ?? { calls: 0, attempts: 0, exhausted: false };
  const budgetStart = budget.calls;
  const budgetAttemptsStart = budget.attempts ?? 0;
  if (budget.exhausted) {
    log(`[BUDGET] Anggaran LLM habis — lewati ${config.title}. Lanjutkan dengan --resume.`);
    return { ok: 0, failed: 0, skipped: 0, charsGained: 0 };
  }
  log(`\n======================================================`);
  log(`[ENRICH] Memulai seri: ${config.title} (AniList: ${config.anilistId})`);
  log(`======================================================`);

  const media = await prisma.media.findUnique({
    where: { anilistId: config.anilistId },
  });

  if (!media) {
    warn(`[WARN] Media ${config.title} belum ada di database. Lewati.`);
    return { ok: 0, failed: 0, skipped: 0, charsGained: 0 };
  }

  // Followup C1 guard (+ master plan 1.5): breadth pass never touches media
  // with REAL lore; template-only media counts as missing and is re-entered.
  if (options.onlyMissingLore) {
    const descCount = await prisma.characterDescription.count({
      where: { character: { mediaId: media.id }, ...realDescWhere },
    });
    if (descCount > 0) {
      log(`[ONLY-MISSING-LORE] ${config.title} sudah punya ${descCount} deskripsi nyata — lewati.`);
      return { ok: 0, failed: 0, skipped: 0, charsGained: 0 };
    }
  }

  // Remember the resolved wiki host so audits don't need the subdomain cache.
  // formatWikiHost keeps the hub `#Page` suffix (followup A2 canonical form).
  if (config.fandomWiki && !media.wikiHost) {
    await prisma.media.update({
      where: { id: media.id },
      data: { wikiHost: formatWikiHost(config.fandomWiki), wikiLicense: "CC-BY-SA-3.0" },
    });
  }

  // 1. Fetch expanded characters from AniList API (resilient)
  // ponytail: hoisted only so the alt-roster fallback can pass title synonyms (plan 3.2).
  let anilistSynonyms: string[] = [];
  try {
    log(`[AniList] Mengambil daftar karakter resmi...`);
    const anilistDetail = await fetchMediaDetail(config.anilistId);
    anilistSynonyms = anilistDetail.synonyms ?? [];
    log(`[AniList] Ditemukan ${anilistDetail.characters.length} karakter.`);

    // Upsert all characters from AniList to ensure images and aliases are accurate.
    // Names are normalized first: AniList returns e.g. "Noritoshi  Kamo" /
    // "Bang " — exact-name lookup missed the clean row and created a duplicate.
    // Exact-tier resolver fallback covers name-order variants ("Aoi Akane"
    // vs existing "Akane Aoi") the same way.
    const knownChars = await prisma.character.findMany({ where: { mediaId: media.id } });
    for (const c of anilistDetail.characters) {
      const cleanName = normalizeName(c.name);
      let existing = knownChars.find((x) => x.name === cleanName);
      if (!existing) {
        // Exact-tier hits across the whole roster: >1 row means ambiguous
        // (duplicate/alias collision). Never `character.create` a third row
        // for an ambiguous name — the existing duplicates must be merged.
        const exactHits = knownChars.filter((x) => {
          const hit = resolveCharacterMatch(cleanName, [x]);
          return hit !== null && EXACT_TIER_RULES.has(hit.rule);
        });
        if (exactHits.length > 1) {
          warn(
            `[ANILIST-SKIP] "${cleanName}" cocok >1 baris (${exactHits.map((x) => x.name).join(", ")}) — tidak membuat duplikat; merge dulu.`,
          );
          continue;
        }
        if (exactHits.length === 1) {
          existing = exactHits[0];
        } else {
          const m = resolveCharacterMatch(cleanName, knownChars);
          if (m) existing = knownChars.find((x) => x.id === m.id);
        }
      }

      if (existing) {
        // Update image if existing has placeholder
        if (c.imageUrl && (!existing.imageUrl || existing.imageUrl.startsWith("/images/"))) {
          await prisma.character.update({
            where: { id: existing.id },
            data: { imageUrl: c.imageUrl, aliases: Array.from(new Set([...existing.aliases, ...c.aliases])) },
          });
          await recordProvenance(existing.id, "anilist", "image");
        }
      } else {
        const created = await prisma.character.create({
          data: {
            mediaId: media.id,
            name: cleanName,
            aliases: c.aliases,
            imageUrl: c.imageUrl || "",
            introducedAtChapter: 1, // Will be refined by Gemini
          },
        });
        await recordProvenance(created.id, "anilist", "roster");
        knownChars.push(created);
      }
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    warn(`[AniList-WARN] Gagal mengambil karakter AniList (${msg}). Melanjutkan dengan karakter di database.`);
  }

  // Reload all characters in media
  let dbCharacters = await prisma.character.findMany({
    where: { mediaId: media.id },
  });

  // If AniList and Fandom both left this series empty, try the fallback
  // sources so there is something to enrich at all.
  if (dbCharacters.length === 0) {
    try {
      const altRoster = await fetchAltCharacterRoster(
        media.title,
        anilistSynonyms,
        media.type === "MANHWA" ? "MANHWA" : "MANGA",
        40,
        // Bangumi per-media opt-in (plan 3.1): this branch is 0-char media only.
        { sources: ["bangumi"], mediaCharCount: dbCharacters.length },
      );
      if (altRoster.length > 0) {
        log(`[Sumber Alt] Menemukan ${altRoster.length} karakter untuk ${media.title}.`);
        for (const rc of altRoster) {
          const created = await prisma.character.create({
            data: {
              mediaId: media.id,
              name: normalizeName(rc.name),
              aliases: rc.aliases,
              imageUrl: rc.imageUrl || "",
              introducedAtChapter: 1,
            },
          });
          await recordProvenance(created.id, rc.source, "roster", {
            confidence: "roster-only",
          });
        }
        dbCharacters = await prisma.character.findMany({ where: { mediaId: media.id } });
      }
    } catch (err) {
      warn(`[WARN] Gagal mengambil roster alternatif: ${(err as Error).message}`);
    }
  }

  log(`[DB] Total ${dbCharacters.length} karakter terdaftar di DB untuk ${media.title}.`);

  const allNamesList = dbCharacters.map((c) => c.name);

  // 2. Process priority characters via Fandom + Gemini
  // Fallback global: seri tanpa override → proses karakter pertama.
  // Tidak ada skip berdasarkan lore lama — setiap run mengekstrak ulang dan
  // menimpa hasil sebelumnya, jadi lore yang salah tidak pernah menetap.
  let priorityNames = config.mainCharacters;
  if (priorityNames.length === 0) {
    const limitArg = options.limit ?? process.argv.find((a) => a.startsWith("--limit="));
    const autoLimit = limitArg ? Math.max(1, parseInt(limitArg.split("=")[1], 10) || 15) : 15;
    // DB-driven targeting (Blocker 2): with --resume only characters WITHOUT
    // descriptions are candidates, so a completed character drops out of the
    // next run's slice and the cursor advances instead of re-picking the same
    // first 15 forever. Stable order (chapter, name) makes runs deterministic.
    const candidates = await prisma.character.findMany({
      where: {
        mediaId: media.id,
        // Master plan 1.5: "none" = no REAL description — template-only
        // characters (all texts match the template stub) are candidates again.
        ...(options.resume || options.onlyMissingLore
          ? { descriptions: { none: { ...realDescWhere } } }
          : {}),
      },
      orderBy: [{ introducedAtChapter: "asc" }, { name: "asc" }],
      take: options.resume || options.onlyMissingLore ? autoLimit * 4 + 100 : autoLimit,
      select: { name: true },
    });
    const noInfo =
      (options.resume || options.onlyMissingLore) && !options.retryNoInfo
        ? loadNoInfo()
        : new Set<string>();
    priorityNames = candidates
      .filter((c) => !noInfo.has(noInfoKey(config.anilistId, c.name)))
      .slice(0, autoLimit)
      .map((c) => c.name);
    log(`[AUTO] Seri "${media.title}" tanpa override → auto-pilih ${priorityNames.length} karakter untuk pengayaan.`);
  }
  let okChars = 0;
  let failedChars = 0;
  let skippedChars = 0;
  let charsGained = 0;
  const overBudget = () => {
    if (budget.exhausted) return true;
    // Global counter across the whole run (options.budget, created in main).
    if (consumeBudget(budget, options.maxLlmCalls)) {
      log(`[BUDGET] --max-llm-calls=${options.maxLlmCalls} tercapai (global). Hentikan run; lanjutkan dengan --resume.`);
      return true;
    }
    return false;
  };

  // Attempts accounting (plan 2.1): fold the gemini.ts request counter into
  // the shared budget at each point where a character's LLM work ends.
  let attemptsMarker = getLlmRequestAttempts();
  const tallyAttempts = () => {
    const now = getLlmRequestAttempts();
    budget.attempts = (budget.attempts ?? 0) + (now - attemptsMarker);
    attemptsMarker = now;
    if (options.maxLlmAttempts !== undefined && budget.attempts >= options.maxLlmAttempts) {
      budget.exhausted = true;
    }
  };

  for (const charName of priorityNames) {
    if (options.isCancelled?.()) break;
    options.onCharacter?.(charName);
    log(`\n--- Memproses Karakter: ${charName} (${config.title}) ---`);
    // Resolve ONCE against the full roster (integrity plan 1.4). The old
    // per-row `find(resolveCharacterName(name, [c]))` was first-match-wins:
    // a fuzzy hit on an earlier row beat the exact row further down, so
    // lore landed on the wrong character (37% of sampled batch rows).
    const match = resolveCharacterMatch(charName, dbCharacters);
    if (!match || !EXACT_TIER_RULES.has(match.rule)) {
      log(
        match
          ? `[SKIP-FUZZY] ${charName} hanya cocok fuzzy (${match.rule}) — tidak menulis lore.`
          : `[SKIP-AMBIGUOUS] ${charName} tidak cocok persis/kosong di roster (0 atau >1 kandidat).`,
      );
      skippedChars++;
      continue;
    }
    const dbChar = dbCharacters.find((c) => c.id === match.id)!;

    if (!dbChar) {
      log(`[SKIP] Karakter ${charName} tidak ditemukan di database.`);
      skippedChars++;
      continue;
    }

    if (options.resume) {
      // Master plan 1.5: only REAL descriptions count as done.
      const existing = await prisma.characterDescription.count({
        where: { characterId: dbChar.id, ...realDescWhere },
      });
      if (existing > 0) {
        log(`[RESUME-SKIP] ${dbChar.name} sudah punya ${existing} deskripsi nyata.`);
        skippedChars++;
        continue;
      }
    }

    let parsed: GeminiParsedCharacter | null = null;
    let loreSource: ProvenanceSource = "synthesis";
    let sourcedDebut: number | null = null;
    let sourcedLast: number | null = null;
    if (isBrokenImageUrl(dbChar.imageUrl)) {
      const portrait = config.fandomWiki ? await fetchCharacterImage(config.fandomWiki, dbChar.name, dbChar.aliases) : null;
      if (portrait) {
        await prisma.character.update({ where: { id: dbChar.id }, data: { imageUrl: portrait } });
        await recordProvenance(dbChar.id, "fandom", "image");
      }
    }

    // A. Try fetching real Fandom wikitext
    try {
      log(`[Fandom] Mencari wikitext di ${config.fandomWiki}.fandom.com...`);
      const wikiRes = await fetchCharacterWikitextSmart(
        config.fandomWiki,
        charName,
        dbChar.aliases,
        media.title
      );

      sourcedDebut = wikiRes ? parseDebutFromWikitext(wikiRes.wikitext) : null;
      if (sourcedDebut !== null && sourcedDebut <= media.totalChapters) {
        dbChar.introducedAtChapter = sourcedDebut;
        dbChar.debutKnown = true;
        await prisma.character.update({ where: { id: dbChar.id }, data: { introducedAtChapter: sourcedDebut, debutKnown: true } });
        await recordProvenance(dbChar.id, "fandom", "debut");
      } else {
        sourcedDebut = null;
      }
      const rawLast = wikiRes ? parseLastAppearanceFromWikitext(wikiRes.wikitext) : null;
      if (rawLast !== null && rawLast <= media.totalChapters) {
        sourcedLast = rawLast;
        await prisma.character.update({ where: { id: dbChar.id }, data: { lastAppearanceChapter: rawLast } });
        await recordProvenance(dbChar.id, "fandom", "lastAppearance");
      }
      if (wikiRes && wikiRes.wikitext.length > 500) {
        if (overBudget()) break;
        const cleaned = cleanWikitextForLLM(wikiRes.wikitext, 12000);
        log(`[Fandom] Menemukan wikitext untuk "${wikiRes.title}" (${wikiRes.wikitext.length} chars, dibersihkan jadi ${cleaned.length} chars).`);
        log(`[Ekstraksi] Mengekstrak data temporal via rantai provider (provider nyata di log attempt)...`);
        parsed = await parseCharacterWikitext(
          cleaned,
          dbChar.name,
          media.chapterNumberingSource,
          media.totalChapters
        );
        if (parsed) loreSource = "fandom";
      } else {
        log(`[Fandom] Wikitext untuk ${charName} tidak ditemukan atau terlalu pendek.`);
      }
    } catch (err: unknown) {
      if (isNetworkAbortError(err)) throw err;
      const msg = err instanceof Error ? err.message : String(err);
      warn(`[WARN] Gagal mengambil/memproses Fandom wikitext untuk ${charName}: ${msg}`);
    }

    // A2. Fallback sources (Wikipedia / Kitsu) when there is no Fandom wiki or
    //     the wiki has no page for this character. The prose goes through the
    //     exact same AI extractor, so chapter bounding is unchanged.
    if (!parsed) {
      try {
        const alt = await fetchAltCharacterText(
          media.title,
          dbChar.name,
          [],
          media.type === "MANHWA" ? "MANHWA" : "MANGA",
        );
        if (alt && alt.text.length >= 200) {
          if (overBudget()) break;
          const cleaned = cleanWikitextForLLM(alt.text, 12000);
          log(`[Sumber Alt] ${alt.attribution} → ${cleaned.length} chars.`);
          parsed = await parseCharacterWikitext(
            cleaned,
            dbChar.name,
            media.chapterNumberingSource,
            media.totalChapters,
          );
          if (parsed) loreSource = alt.source;
        }
      } catch (err) {
        if (isNetworkAbortError(err)) throw err;
        warn(`[WARN] Sumber alternatif gagal untuk ${charName}: ${(err as Error).message}`);
      }
    }

    // B. Fallback: Lore synthesis with Gemini if wikitext failed
    if (!parsed) {
      if (overBudget()) break;
      try {
        log(`[Ekstraksi] Menggunakan ekstraksi lore terarah (sintesis) untuk ${charName}...`);
        parsed = await synthesizeLoreViaGemini(charName, media.title, media.totalChapters, allNamesList);
        loreSource = "synthesis";
      } catch (err: unknown) {
        if (isNetworkAbortError(err)) throw err;
        const msg = err instanceof Error ? err.message : String(err);
        logError(`[FAIL] Gagal sintesis lore untuk ${charName}: ${msg}`);
        failedChars++;
        tallyAttempts();
        continue;
      }
    }

    if (!parsed) {
      logError(`[FAIL] Tidak ada lore ter-parse untuk ${charName} (${media.title}).`);
      failedChars++;
      tallyAttempts();
      continue;
    }

    // P1.10: an extraction that only admitted "no character-specific info" is
    // a marker, not lore. Skip every write so no fabricated status/relationship
    // survives, and remember the character so later batches do not re-pay.
    if (parsed.noInfo) {
      markNoInfo(config.anilistId, dbChar.name);
      skippedChars++;
      tallyAttempts();
      continue;
    }

    // C. Update Character debut chapter (+ last appearance when the infobox states one)
    const introduced = sourcedDebut ?? (dbChar.debutKnown ? dbChar.introducedAtChapter : Math.min(Math.max(1, parsed.introducedAtChapter || 1), media.totalChapters));
    await prisma.character.update({
      where: { id: dbChar.id },
      data: {
        introducedAtChapter: introduced,
        ...(sourcedDebut !== null ? { debutKnown: true } : {}),
        ...(sourcedLast !== null ? { lastAppearanceChapter: sourcedLast } : {}),
      },
    });
    if (sourcedDebut === null && !dbChar.debutKnown) {
      // LLM-estimated debut: recorded, but never as authoritative data.
      await recordProvenance(dbChar.id, loreSource, "debut", { confidence: "roster-only" });
    }

    // D. Upsert Descriptions (append-only unless --rewrite, plan 2.1)
    if (parsed.descriptions && parsed.descriptions.length > 0) {
      if (options.rewrite) {
        await prisma.characterDescription.deleteMany({ where: { characterId: dbChar.id } });
      }
      const existingTexts = options.rewrite
        ? new Set<string>()
        : new Set(
            (
              await prisma.characterDescription.findMany({
                where: { characterId: dbChar.id },
                select: { text: true },
              })
            ).map((d) => d.text),
          );
      // Other characters' canonical identities in this media, matched on
      // TOKEN boundaries with same-person variants exempt (plan 1.5). The old
      // canonicalNameKey includes-check let a short name "Thomas" match a
      // legitimate description of "Thomas D. Shurle", "Gerard" vs "Gerard
      // Fragarach", etc. Shared with audit-lore-coverage + background sync.
      const identityEntries = dbCharacters.flatMap((o) => buildIdentityEntries(o));
      let saved = 0;
      for (const desc of parsed.descriptions) {
        try {
          const vFrom = Math.max(1, desc.validFrom || introduced);
          const vUntil = desc.validUntil !== null && desc.validUntil > vFrom ? desc.validUntil : null;
          if (existingTexts.has(desc.text)) continue;
          const foreign = findForeignDescriptionOwner(dbChar, desc.text, identityEntries);
          if (foreign) {
            log(`[DB] Deskripsi ${dbChar.name} dibuang (teks milik karakter lain: ${foreign.source}).`);
            continue;
          }
          validateTemporalBounds(vFrom, vUntil);
          await prisma.characterDescription.create({
            data: {
              characterId: dbChar.id,
              text: desc.text,
              validFrom: vFrom,
              validUntil: vUntil,
              isSensitive: Boolean(desc.isSensitive),
            },
          });
          await recordProvenance(dbChar.id, loreSource, "description");
          saved++;
        } catch {
          // ignore temporal validation formatting quirk
        }
      }
      if (saved > 0) {
        charsGained++;
        // Character now has real lore: drop its stale [NO-INFO] marker so a
        // later run does not treat it as proven-loreless.
        clearNoInfo(config.anilistId, dbChar.name);
      }
      log(`[DB] ${saved} fase deskripsi disimpan untuk ${dbChar.name}.`);
    }

    // E. Upsert Statuses (append-only unless --rewrite, plan 2.1/2.2)
    if (parsed.statuses && parsed.statuses.length > 0) {
      if (options.rewrite) {
        await prisma.characterStatus.deleteMany({ where: { characterId: dbChar.id } });
      }
      // Plan 2.2: an "Unknown" status with zero descriptions behind it is
      // evidence-free guesswork (observed pasted onto wrong-row characters).
      const hasDesc =
        (await prisma.characterDescription.count({ where: { characterId: dbChar.id, ...realDescWhere } })) > 0;
      for (const st of parsed.statuses) {
        try {
          if (!hasDesc && (st.status || "").toLowerCase() === "unknown") continue;
          const vFrom = Math.max(1, st.validFrom || introduced);
          const vUntil = st.validUntil !== null && st.validUntil > vFrom ? st.validUntil : null;
          validateTemporalBounds(vFrom, vUntil);
          await prisma.characterStatus.create({
            data: {
              characterId: dbChar.id,
              status: st.status || "Alive",
              validFrom: vFrom,
              validUntil: vUntil,
              isSensitive: Boolean(st.isSensitive),
            },
          });
          await recordProvenance(dbChar.id, loreSource, "status");
        } catch {}
      }
      log(`[DB] ${parsed.statuses.length} status disimpan untuk ${dbChar.name}.`);
    }

    // F. Upsert Factions
    if (parsed.factions && parsed.factions.length > 0) {
      for (const f of parsed.factions) {
        if (!f.factionName || !f.factionName.trim()) continue;
        const factionTitle = f.factionName.trim();
        let faction = await prisma.faction.findFirst({
          where: { mediaId: media.id, name: { equals: factionTitle, mode: "insensitive" } },
        });

        if (!faction) {
          faction = await prisma.faction.create({
            data: {
              mediaId: media.id,
              name: factionTitle,
              introducedAtChapter: Math.max(1, f.validFrom || introduced),
              colorHex: FACTION_COLORS[hashString(`${media.id}:${factionTitle}`) % FACTION_COLORS.length],
            },
          });
        }

        const vFrom = Math.max(1, f.validFrom || introduced);
        const vUntil = f.validUntil !== null && f.validUntil > vFrom ? f.validUntil : null;

        // Re-runs overwrite: drop any prior membership of this character in
        // this faction, then write the freshly parsed one.
        await prisma.factionMembership.deleteMany({
          where: { factionId: faction.id, characterId: dbChar.id },
        });
        await prisma.factionMembership.create({
          data: {
            factionId: faction.id,
            characterId: dbChar.id,
            validFrom: vFrom,
            validUntil: vUntil,
            isSensitive: Boolean(f.isSensitive),
          },
        });
        await recordProvenance(dbChar.id, loreSource, "faction");
      }
    }

    // G. Upsert Relationships
    if (parsed.relationships && parsed.relationships.length > 0) {
      let relCount = 0;
      for (const r of parsed.relationships) {
        if (!r.targetName || !r.relationType) continue;

        // Plan 1.3/2.2: relationships are destructive writes — exact-tier
        // matches only, never fuzzy guesses.
        const relMatch = resolveCharacterMatch(r.targetName, dbCharacters);
        const targetCharId =
          relMatch && EXACT_TIER_RULES.has(relMatch.rule) ? relMatch.id : null;
        if (!targetCharId || targetCharId === dbChar.id) continue;
        const targetChar = dbCharacters.find((c) => c.id === targetCharId);

        const vFrom = Math.max(1, r.validFrom || introduced, introduced, targetChar?.introducedAtChapter ?? 1);
        const vUntil = r.validUntil !== null && r.validUntil > vFrom ? r.validUntil : null;

        try {
          validateTemporalBounds(vFrom, vUntil);

          // Re-runs overwrite: drop prior same-type lines on this unordered
          // pair, then write the freshly parsed one — no stacking.
          await prisma.relationship.deleteMany({
            where: {
              mediaId: media.id,
              relationType: r.relationType,
              OR: [
                { sourceCharacterId: dbChar.id, targetCharacterId: targetCharId },
                { sourceCharacterId: targetCharId, targetCharacterId: dbChar.id },
              ],
            },
          });
          await prisma.relationship.create({
            data: {
              mediaId: media.id,
              sourceCharacterId: dbChar.id,
              targetCharacterId: targetCharId,
              relationType: r.relationType,
              validFrom: vFrom,
              validUntil: vUntil,
              isSensitive: Boolean(r.isSensitive),
            },
          });
          await recordProvenance(dbChar.id, loreSource, "relationship");
          relCount++;
        } catch {}
      }
      log(`[DB] ${relCount} relasi tersambung disimpan untuk ${dbChar.name}.`);
    }

    okChars++;
    tallyAttempts();
    // Gentle delay between character calls to keep API latency healthy
    await new Promise((r) => setTimeout(r, 1500));
  }

  // K4: a completed pass over real candidates that gained nothing (empty
  // wikitext + synthesis returned 0 phases) must not loop every batch.
  // Budget exhaustion mid-series is not evidence of emptiness — skip then.
  if (
    priorityNames.length > 0 &&
    charsGained === 0 &&
    okChars + failedChars > 0 &&
    !budget.exhausted &&
    !options.isCancelled?.()
  ) {
    markAttemptedEmpty(config.anilistId);
    log(`[SKIP-EMPTY] ${config.title}: 0 deskripsi dari ${priorityNames.length} kandidat — ditandai attempted-empty.`);
  } else if (charsGained > 0) {
    clearAttemptedEmpty(config.anilistId);
  }

  log(
    `[DONE] ${config.title}: ok=${okChars} failed=${failedChars} skipped=${skippedChars} charsGained=${charsGained} llmCalls=${budget.calls - budgetStart} llmAttempts=${(budget.attempts ?? 0) - budgetAttemptsStart}`,
  );
  try {
    await prisma.syncLog.create({
      data: {
        mode: "enrich",
        level: failedChars > 0 ? "warn" : "success",
        message: `enrich ${config.title}: ok=${okChars} failed=${failedChars} skipped=${skippedChars} charsGained=${charsGained} llmCalls=${budget.calls - budgetStart} llmAttempts=${(budget.attempts ?? 0) - budgetAttemptsStart}`,
      },
    });
  } catch {
    // Audit row only; the run itself already logged to console.
  }
  return { ok: okChars, failed: failedChars, skipped: skippedChars, charsGained };
}

async function main() {
  const args = process.argv.slice(2);
  const targetIdArg = args.find((a) => a.startsWith("--mediaId="));
  const targetId = targetIdArg ? parseInt(targetIdArg.split("=")[1], 10) : null;
  const budgetArg = args.find((a) => a.startsWith("--max-llm-calls="));
  const maxLlmCalls = budgetArg ? Math.max(0, parseInt(budgetArg.split("=")[1], 10) || 0) : undefined;
  const attemptsArg = args.find((a) => a.startsWith("--max-llm-attempts="));
  const maxLlmAttempts = attemptsArg ? Math.max(0, parseInt(attemptsArg.split("=")[1], 10) || 0) : undefined;
  const resume = args.includes("--resume");
  const onlyMissingLore = args.includes("--only-missing-lore");
  const rewrite = args.includes("--rewrite");
  // Retry flags escape the skip markers (K4 attempted-empty + P1.10 NO-INFO)
  // for manual/periodic re-enrichment without editing files by hand.
  const retryNoInfo = args.includes("--retry-no-info");
  const retryEmpty = args.includes("--retry-empty");
  const seriesArg = args.find((a) => a.startsWith("--series="));
  const seriesSlug = seriesArg ? seriesArg.split("=")[1].trim().toLowerCase() : null;
  const slugify = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

  console.log("Memulai Auto-Enrichment Pipeline untuk seluruh katalog...");

  // One shared budget for the WHOLE run (Blocker 1) — previously each series
  // got its own counter, so --max-llm-calls=500 over 1.051 series meant up to
  // 1.051×500 calls. `exhausted` stops the loop between series.
  const budget = { calls: 0, attempts: 0, exhausted: false };
  // Attempts cap (plan 2.1): hard limit inside gemini.ts request paths.
  resetLlmRequestAttempts();
  resetLlmTimeouts();
  resetNetworkFailures();
  setLlmAttemptLimit(maxLlmAttempts ?? null);

  // P0.4: fail before [WIKI] and before any LLM call if the first configured
  // provider host cannot resolve. Do not silently continue into an outage.
  try {
    const provider = (await getAiProviders()).find((p) => p.enabled && p.apiKey && p.models.length > 0);
    const baseUrl = provider?.baseUrl || "https://api.groq.com/openai/v1";
    const host = provider?.kind === "gemini" ? "generativelanguage.googleapis.com" : new URL(baseUrl).hostname;
    await dns.lookup(host);
    console.log(`[PREFLIGHT] DNS ${host} OK.`);
  } catch (err) {
    try {
      fs.writeFileSync(
        path.resolve(process.cwd(), ".enrich-network-aborts.json"),
        JSON.stringify({ at: new Date().toISOString(), failures: getNetworkFailures(), aborts: 1, phase: "preflight" }, null, 2),
      );
    } catch {}
    console.error(`[ABORT-NETWORK] preflight DNS gagal: ${err instanceof Error ? err.message : String(err)} — 0 call dipakai.`);
    return;
  }

  // Wave2 item7 (plan 5.3 moved earlier): hold the LORE advisory lock from
  // BEFORE the initial resolution stage (buildSeriesConfigs resolves wiki
  // subdomains for minutes and writes wikiHost). Previously the lock was
  // taken after resolution, so a running batch looked idle ("lock bebas")
  // and a second batch could start meanwhile.
  const lock = await acquireSyncLock(SYNC_LOCKS.LORE);
  if (!lock.acquired) {
    console.error("[LOCK] LORE sync lock sedang dipegang proses lain. Batch dibatalkan.");
    process.exit(2);
  }

  let configs = await buildSeriesConfigs(targetId);
  if (seriesSlug) {
    configs = configs.filter((c) => slugify(c.title) === seriesSlug || String(c.anilistId) === seriesSlug);
    console.log(`[SERIES] --series=${seriesSlug} → ${configs.length} seri cocok.`);
  }
  if (onlyMissingLore && !targetId && !seriesSlug) {
    // Followup C1: breadth targeting — media with characters but zero
    // descriptions, dedicated wiki first (same rank order as --resume).
    const noInfo = retryNoInfo ? new Set<string>() : loadNoInfo();
    const targetIds: string[] = [];
    let skippedAllNoInfo = 0;
    for (const c of configs) {
      const m = await prisma.media.findUnique({ where: { anilistId: c.anilistId }, select: { id: true } });
      if (!m) continue;
      const [charCount, descCount] = await Promise.all([
        prisma.character.count({ where: { mediaId: m.id } }),
        // Master plan 1.5: template-only media is a candidate again.
        prisma.characterDescription.count({
          where: { character: { mediaId: m.id }, ...realDescWhere },
        }),
      ]);
      if (charCount > 0 && descCount === 0) {
        if (c.mainCharacters.length === 0 && noInfo.size > 0) {
          const chars = await prisma.character.findMany({
            where: { mediaId: m.id },
            select: { name: true },
          });
          if (chars.every((ch) => noInfo.has(noInfoKey(c.anilistId, ch.name)))) {
            skippedAllNoInfo++;
            continue;
          }
        }
        targetIds.push(String(c.anilistId));
      }
    }
    if (skippedAllNoInfo > 0) {
      console.log(`[SKIP-NOINFO-MEDIA] ${skippedAllNoInfo} seri dilewati (seluruh karakter sudah ditandai NO-INFO).`);
    }
    // K4: drop media a completed pass already proved empty (F7 loop guard).
    const attemptedEmpty = retryEmpty ? new Set<number>() : loadAttemptedEmpty();
    const keptIds = targetIds.filter((id) => !attemptedEmpty.has(Number(id)));
    if (keptIds.length < targetIds.length) {
      console.log(`[SKIP-EMPTY] ${targetIds.length - keptIds.length} seri attempted-empty dilewati.`);
    }
    const keep = new Set(keptIds);
    configs = configs.filter((c) => keep.has(String(c.anilistId)));
    console.log(`[ONLY-MISSING-LORE] ${configs.length} seri kandidat (karakter>0, deskripsi=0).`);
  }
  if ((resume || onlyMissingLore) && !targetId && !seriesSlug) {
    // Pilot order: dedicated Fandom wiki first (real wikitext → grounded
    // extraction), hub-page targets next, no-wiki last (synthesis only).
    // K6: umbrella hosts rank as hubs at best, never dedicated; proven
    // "the-…" prefix collisions ("the-genius") rank as no-wiki.
    const rank = (c: SeriesMapping) => {
      const w = c.fandomWiki;
      if (!w) return 2;
      if (w.includes("#")) return 1;
      if (isMultiSeriesWiki(w)) return 1;
      // Bare hub target (webtoon/vsbattles/... tanpa #Page): roster-nya bukan
      // series-scoped (fetcher mengembalikan []), jadi setara tanpa wiki.
      if (isHubWiki(w)) return 2;
      const sub = w.replace(/\.fandom\.com$/, "").toLowerCase();
      if (sub.startsWith("the-") && isPrefixOnlyCandidate(c.title, sub)) return 2;
      return 0;
    };
    configs = configs
      .map((c, i) => ({ c, i }))
      .sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i)
      .map(({ c }) => c);
  }

  // Master plan 1.6: one parseable summary line per batch. Coverage deltas
  // are measured on the DB (real descriptions), never inferred from ok=.
  const coverageBefore = await realCoverageCounts();
  let totalOk = 0;
  let totalFailed = 0;
  let totalSkipped = 0;
  let networkAborts = 0;
  try {
    for (const config of configs) {
      if (targetId && config.anilistId !== targetId) continue;
      if (budget.exhausted) break;
      try {
        const stats = await enrichMedia(config, {
          resume,
          onlyMissingLore,
          maxLlmCalls,
          maxLlmAttempts,
          budget,
          rewrite,
          retryNoInfo,
        });
        totalOk += stats.ok;
        totalFailed += stats.failed;
        totalSkipped += stats.skipped;
      } catch (err) {
        if (!isNetworkAbortError(err)) throw err;
        networkAborts++;
        try {
          fs.writeFileSync(
            path.resolve(process.cwd(), ".enrich-network-aborts.json"),
            JSON.stringify({ at: new Date().toISOString(), failures: getNetworkFailures(), aborts: networkAborts }, null, 2),
          );
        } catch {}
        console.error(`[ABORT-NETWORK] ${getConsecutiveNetworkFailures()} kegagalan jaringan berturut-turut — run dihentikan, sisa anggaran dipertahankan.`);
        break;
      }
    }
  } finally {
    await lock.release();
  }
  const attemptsTotal = budget.attempts ?? 0;
  const ratio = budget.calls > 0 ? (attemptsTotal / budget.calls).toFixed(2) : "0.00";
  console.log(
    `[BUDGET] Total LLM calls run ini: ${budget.calls}${maxLlmCalls !== undefined ? `/${maxLlmCalls}` : ""} attempts=${attemptsTotal}${maxLlmAttempts !== undefined ? `/${maxLlmAttempts}` : ""} attempts/call=${ratio}`,
  );
  const coverageAfter = await realCoverageCounts();
  console.log(
    `[BATCH-SUMMARY] attempts=${attemptsTotal} ok=${totalOk} failed=${totalFailed} skip=${totalSkipped} timeouts=${getLlmTimeouts()} network_failures=${getNetworkFailures()} network_aborts=${networkAborts} chars_gained=${coverageAfter.chars - coverageBefore.chars} media_gained=${coverageAfter.media - coverageBefore.media}`,
  );

  console.log("\n======================================================");
  if (networkAborts > 0) {
    console.log(`RUN DIHENTIKAN: ${networkAborts} abort jaringan — periksa log lalu lanjutkan dengan --resume.`);
  } else if (budget.exhausted) {
    console.log("RUN DIHENTIKAN: anggaran LLM tercapai — lanjutkan dengan --resume.");
  } else {
    console.log("SELURUH DATA KATALOG TELAH BERHASIL DIPERKAYA VIA API!");
  }
  console.log("======================================================");
}

const isDirectRun =
  typeof process !== "undefined" &&
  Array.isArray(process.argv) &&
  process.argv[1]?.replace(/\\/g, "/").endsWith("/enrich-all.ts");

if (isDirectRun) {
  main()
    .catch((e) => {
      console.error("FATAL ERROR:", e);
      process.exit(1);
    })
    .finally(() => prisma.$disconnect());
}
