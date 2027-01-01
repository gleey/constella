/**
 * Background Sync Service & Automation Engine.
 * 
 * TWO-TIER ARCHITECTURE:
 *  Tier 1 — Catalog Sync (NO AI, cached):
 *    Discovers trending manhwa from AniList, syncs covers, characters, and images
 *    from AniList + Fandom Wiki. Runs automatically in background daemon. Zero AI token cost.
 *
 *  Tier 2 — Lore Sync (AI-powered, manual trigger only):
 *    Parses Fandom wikitext via Gemini/Groq for temporal descriptions, relationships,
 *    statuses, and factions. Only runs when explicitly triggered via API.
 */

import { prisma } from "./prisma";
import { fetchMediaDetail, fetchPopularMedia, mediaTitleForms } from "./anilist";
import {
  resolveFandomWikiSubdomain,
  fetchCharacterImage,
  fetchFandomCategoryCharactersPaginated,
  fetchCharacterTimeline,
  formatWikiHost,
  FandomTransientError,
} from "./fandom";
import {
  getLlmRequestAttempts,
  resetLlmRequestAttempts,
  setLlmAttemptLimit,
  getNetworkFailures,
  getConsecutiveNetworkFailures,
  resetNetworkFailures,
  isNetworkAbortError,
  getLlmTimeouts,
  resetLlmTimeouts,
} from "./gemini";
import { isMetaPageName, isPlaceholderName, resolveCharacterName } from "./name-resolution";
import { fetchAltCharacterRoster } from "./alt-sources";
import { normalizeName, shouldMergeCharacters, canonicalizeName } from "./name-dedupe";
import { saveMediaRelations } from "./media-relations";
import { lastAppearanceAfterDebut } from "./character-timeline";
import { enrichMedia, loadAttemptedEmpty, type LlmBudget } from "../../scripts/enrich-all";
import { buildSeriesConfigs, type SeriesMapping } from "../../scripts/series-config";
import { resolveTotalChapters } from "./chapter-count";
import { acquireSyncLock, isSyncLockHeld, SYNC_LOCKS, type SyncLockHandle } from "./sync-lock";
import { recordProvenance, type ProvenanceSource } from "./provenance";
import { isBrokenImageUrl } from "./auto-sync";
import { cacheClear } from "./api-cache";
import { resetFetchPool } from "./fetch-pool";

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

export interface BackgroundSyncState {
  isRunning: boolean;
  cancelling: boolean;
  syncMode: "catalog" | "lore" | null;
  startedAt: string | null;
  finishedAt: string | null;
  progress: number; // 0 to 100
  currentSeries: string;
  currentCharacter: string;
  totalSeries: number;
  completedSeries: number;
  logs: string[];
  lastError: string | null;
  lastCatalogSync: string | null;
  lastLoreSync: string | null;
  /** P4.3: transport health of the current/last lore run. */
  networkFailures: number;
  networkAborts: number;
  llmAttempts: number;
  llmTimeouts: number;
}

const INITIAL_STATE: BackgroundSyncState = {
  isRunning: false,
  cancelling: false,
  syncMode: null,
  startedAt: null,
  finishedAt: null,
  progress: 0,
  currentSeries: "",
  currentCharacter: "",
  totalSeries: 0,
  completedSeries: 0,
  logs: [],
  lastError: null,
  lastCatalogSync: null,
  lastLoreSync: null,
  networkFailures: 0,
  networkAborts: 0,
  llmAttempts: 0,
  llmTimeouts: 0,
};

interface SyncControl {
  activeRunId: number;
  cancelRequested: boolean;
}

/**
 * Next.js loads this module in more than one bundle (instrumentation daemon
 * vs. API route). Keep state + cancel flags on globalThis so the API can see
 * and stop a sync that the daemon started, and vice versa.
 */
const shared = (() => {
  const g = globalThis as unknown as {
    __constellaSyncStore?: { state: BackgroundSyncState; control: SyncControl };
  };
  if (!g.__constellaSyncStore) {
    g.__constellaSyncStore = {
      state: { ...INITIAL_STATE, logs: [] },
      control: { activeRunId: 0, cancelRequested: false },
    };
  }
  return g.__constellaSyncStore;
})();

const globalState = shared.state;
const control = shared.control;

function isRunActive(runId: number): boolean {
  return runId === control.activeRunId && !control.cancelRequested;
}

/**
 * Purge guard (followup A1): never delete the existing cast when every
 * source returned an empty cast for this run. One transient AniList/Fandom
 * failure must not cascade-delete a series' roster + lore.
 */
export function shouldPurgeStaleCast(
  toSyncCount: number,
  staleCount: number,
  rosterSourceFailed = false,
): boolean {
  return !rosterSourceFailed && toSyncCount > 0 && staleCount > 0;
}

/**
 * Hardening C1: split stale rows into purgeable (no lore) vs lore-bearing
 * (kept for manual review). Pure so the guard is unit-testable like
 * shouldPurgeStaleCast; the caller supplies the lore-bearing id set.
 */
export function splitStaleByLore<T extends { id: string }>(
  stale: T[],
  loreIds: ReadonlySet<string>,
): { purge: T[]; keep: T[] } {
  const purge: T[] = [];
  const keep: T[] = [];
  for (const c of stale) (loreIds.has(c.id) ? keep : purge).push(c);
  return { purge, keep };
}

function addLog(msg: string) {
  const timestamp = new Date().toLocaleTimeString();
  const entry = `[${timestamp}] ${msg}`;
  globalState.logs.push(entry);
  if (globalState.logs.length > 200) {
    globalState.logs.shift();
  }
  console.log(`[BackgroundSync] ${msg}`);

  // Persist to SyncLog for the admin activity page. Fire-and-forget so a slow
  // or failed insert never blocks the sync loop.
  const level = /\b(error|fatal|gagal|failed)\b/i.test(msg)
    ? "error"
    : /\b(warn|warning|dilewati|skip|dibuang|kosong)\b/i.test(msg)
      ? "warn"
      : /\b(berhasil|selesai|sukses|done)\b/i.test(msg)
        ? "success"
        : "info";
  prisma.syncLog
    .create({ data: { mode: globalState.syncMode ?? "system", level, message: msg } })
    .catch(() => {});
}

/** Reset the visible log for a fresh manual run so stale entries don't dilute it. */
function clearLogs() {
  globalState.logs = [];
}

/** Keep 30 days of persisted sync history; runs at the start of each sync. */
async function pruneSyncLogs() {
  await prisma.syncLog
    .deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) } } })
    .catch(() => {});
}

/** Bounded worker pool: at most `concurrency` workers pull items in order. */
export async function runWithConcurrency<T>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<void>,
): Promise<void> {
  const limit = Math.max(1, Math.min(items.length, Math.floor(concurrency) || 1));
  let next = 0;
  const runners = Array.from({ length: limit }, async () => {
    while (next < items.length) {
      const i = next++;
      await worker(items[i], i);
    }
  });
  await Promise.all(runners);
}

/**
 * Parallel lore extraction width. Default 2; env LORE_SYNC_CONCURRENCY
 * overrides (clamped 1-5). Set 1 to restore the old fully-sequential loop.
 * ponytail: ceiling 5 guards free-tier rate limits; parsers already retry 429s.
 */
export function getLoreSyncConcurrency(): number {
  const raw = Number.parseInt(process.env.LORE_SYNC_CONCURRENCY ?? "", 10);
  if (!Number.isFinite(raw)) return 2;
  return Math.min(5, Math.max(1, raw));
}


// P4: shared targeting rules for manual/build lore sync. Real lore excludes
// template stubs, matching the CLI's --only-missing-lore basis.
const TEMPLATE_DESC_TEXT = "is a character featured in";
const REAL_DESC_WHERE = { NOT: { text: { contains: TEMPLATE_DESC_TEXT, mode: "insensitive" as const } } };

export function getLoreCharLimit(raw = process.env.LORE_SYNC_CHAR_LIMIT): number {
  const n = Number.parseInt(raw ?? "", 10);
  if (!Number.isFinite(n) || n <= 0) return 40;
  return Math.min(200, Math.max(1, n));
}

export function getLoreAttemptLimit(raw = process.env.LORE_SYNC_MAX_ATTEMPTS): number {
  const n = Number.parseInt(raw ?? "", 10);
  if (!Number.isFinite(n) || n <= 0) return 600;
  return Math.max(1, n);
}

export function getLoreCallLimit(raw = process.env.LORE_SYNC_MAX_CALLS): number {
  const n = Number.parseInt(raw ?? "", 10);
  if (!Number.isFinite(n) || n <= 0) return 500;
  return Math.max(1, n);
}

async function realLoreMediaIds(): Promise<Set<string>> {
  const rows = await prisma.character.findMany({
    where: { descriptions: { some: REAL_DESC_WHERE } },
    select: { mediaId: true },
    distinct: ["mediaId"],
  });
  return new Set(rows.map((r) => r.mediaId));
}

/** Same pending basis as CLI --only-missing-lore: real description count 0
 *  and not marked attempted-empty (K4 marker). */
export function filterPendingLoreMedia<T extends { id: string; anilistId: number }>(
  mediaWithChars: readonly T[],
  realMediaIds: ReadonlySet<string>,
  attemptedEmpty: ReadonlySet<number>,
): T[] {
  return mediaWithChars.filter((m) => !realMediaIds.has(m.id) && !attemptedEmpty.has(m.anilistId));
}

async function selectPendingLoreMedia(
  targetAnilistId?: number,
  batch?: number,
): Promise<{
  selected: Array<{ id: string; anilistId: number; title: string }>;
  pendingCount: number;
}> {
  if (targetAnilistId) {
    const m = await prisma.media.findFirst({
      where: { anilistId: targetAnilistId },
      select: { id: true, anilistId: true, title: true },
    });
    if (!m) throw new Error(`Media AniList ID ${targetAnilistId} tidak ditemukan di database`);
    return { selected: [m], pendingCount: 1 };
  }
  const [withChars, realIds] = await Promise.all([
    prisma.media.findMany({
      where: { characters: { some: {} } },
      orderBy: { title: "asc" },
      select: { id: true, anilistId: true, title: true },
    }),
    realLoreMediaIds(),
  ]);
  const pending = filterPendingLoreMedia(withChars, realIds, loadAttemptedEmpty());
  return {
    selected: batch && batch > 0 ? pending.slice(0, batch) : pending,
    pendingCount: pending.length,
  };
}

/** P4.4: read-only estimate for the admin UI before a token-consuming run. */
export async function previewLoreSync(
  targetAnilistId?: number,
  opts?: { batch?: number; charLimit?: number },
): Promise<{ media: number; characters: number; estimatedCalls: number; charLimit: number; batch?: number }> {
  const { selected } = await selectPendingLoreMedia(targetAnilistId, opts?.batch);
  const charLimit = opts?.charLimit ?? getLoreCharLimit();
  if (selected.length === 0) {
    return { media: 0, characters: 0, estimatedCalls: 0, charLimit, batch: opts?.batch };
  }
  const groups = await prisma.character.groupBy({
    by: ["mediaId"],
    where: {
      mediaId: { in: selected.map((m) => m.id) },
      descriptions: { none: REAL_DESC_WHERE },
    },
    _count: { _all: true },
  });
  const characters = groups.reduce((n, g) => n + g._count._all, 0);
  const estimatedCalls = Math.min(
    getLoreCallLimit(),
    groups.reduce((n, g) => n + Math.min(g._count._all, charLimit), 0),
  );
  return { media: selected.length, characters, estimatedCalls, charLimit, batch: opts?.batch };
}

export function getBackgroundSyncStatus(): BackgroundSyncState {
  return { ...globalState, logs: [...globalState.logs] };
}

// ---------------------------------------------------------------------------
// Tier 1: Catalog Sync — NO AI, only AniList + Fandom APIs (cached)
// ---------------------------------------------------------------------------

/**
 * Discovers and syncs manhwa catalog: media entries, covers, characters, and images.
 * Uses ONLY AniList GraphQL + Fandom MediaWiki APIs. Zero AI token consumption.
 * All API responses are cached in-memory (6-12h TTL).
 */
async function runCatalogSync(
  targetAnilistId?: number,
  runId = 0,
): Promise<"completed" | "cancelled" | "skipped"> {
  const noop: SyncLockHandle = { acquired: true, release: async () => {} };
  let lock: SyncLockHandle = noop;
  let loreLock: SyncLockHandle = noop;
  if (!targetAnilistId) {
    lock = await acquireSyncLock(SYNC_LOCKS.CATALOG);
    if (!lock.acquired) {
      addLog("[Catalog Sync] Dilewati: proses catalog sync CLI/lain sedang memegang advisory lock PostgreSQL.");
      return "skipped";
    }
    // Cross-lock with lore sync / CLI batch chain: both jobs share upstream
    // Fandom rate limits, so catalog sync must never overlap them even if the
    // scheduler's pre-check raced with a batch starting.
    loreLock = await acquireSyncLock(SYNC_LOCKS.LORE);
    if (!loreLock.acquired) {
      await lock.release();
      addLog("[Catalog Sync] Dilewati: proses lore sync/batch sedang memegang advisory lock PostgreSQL.");
      return "skipped";
    }
  }

  await pruneSyncLogs();

  try {
  let targets: { anilistId: number; titleHint?: string }[] = [];

  if (targetAnilistId) {
    targets = [{ anilistId: targetAnilistId }];
  } else {
    // 1. Existing media in database
    const dbMedia = await prisma.media.findMany({ select: { anilistId: true, title: true } });
    const existingIds = new Set(dbMedia.map((m) => m.anilistId));
    targets = dbMedia.map((m) => ({ anilistId: m.anilistId, titleHint: m.title }));

    // 2. Auto-discover top popular + recently updated ongoing manhwa & manga from AniList
    try {
      const [popular, ongoing] = await Promise.all([
        fetchPopularMedia({ page: 1, perPage: 20, countryOfOrigin: "KR", sort: ["POPULARITY_DESC"] }),
        fetchPopularMedia({ page: 1, perPage: 20, countryOfOrigin: "KR", sort: ["UPDATED_AT_DESC"], status: "RELEASING" }),
      ]);
      for (const p of [...popular, ...ongoing]) {
        if (!existingIds.has(p.id)) {
          existingIds.add(p.id);
          targets.push({ anilistId: p.id, titleHint: p.title });
        }
      }
    } catch (e: unknown) {
      addLog(`Discovery AniList error: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  globalState.totalSeries = targets.length;
  globalState.completedSeries = 0;
  globalState.progress = 0;

  addLog(`[Catalog Sync] Memulai sinkronisasi katalog untuk ${targets.length} seri (AniList + Fandom, tanpa AI)...`);

  let cancelled = false;
  for (let sIdx = 0; sIdx < targets.length; sIdx++) {
    if (!isRunActive(runId)) {
      cancelled = true;
      addLog("[Catalog Sync] Proses dibatalkan oleh pengguna.");
      break;
    }
    // Catalog-wide sync probes many unique Fandom origins; drop pooled clients
    // and cached wikitext regularly so the 887 MB VM does not OOM (batch11/12/29).
    if (sIdx > 0 && sIdx % 5 === 0) {
      cacheClear();
      resetFetchPool();
    }
    const target = targets[sIdx];
    globalState.currentSeries = target.titleHint || `AniList #${target.anilistId}`;
    addLog(`[${sIdx + 1}/${targets.length}] Memproses ${globalState.currentSeries}...`);

    try {
      // Fetch media detail from AniList (cached)
      let anilistDetail;
      try {
        anilistDetail = await fetchMediaDetail(target.anilistId);
      } catch (err: unknown) {
        addLog(`Gagal mengambil AniList detail untuk ID ${target.anilistId}: ${err instanceof Error ? err.message : String(err)}`);
      }

      if (!anilistDetail) {
        globalState.completedSeries++;
        globalState.progress = Math.round((globalState.completedSeries / globalState.totalSeries) * 100);
        continue;
      }

      globalState.currentSeries = anilistDetail.title;

      // Chapter count: AniList is null for ongoing series, so resolve through
      // Kitsu/MangaUpdates and keep the previously known value as a floor.
      // This replaces the old static `|| 100` placeholder.
      const previousMedia = await prisma.media.findUnique({
        where: { anilistId: anilistDetail.id },
        select: { totalChapters: true },
      });
      const { totalChapters: resolvedTotalChapters, source: chapterSource } =
        await resolveTotalChapters(anilistDetail, previousMedia?.totalChapters);
      if (chapterSource === "live") {
        addLog(`Chapter live untuk ${anilistDetail.title}: ${resolvedTotalChapters} (AniList belum punya angka).`);
      }

      // Upsert Media with live cover and chapters
      const media = await prisma.media.upsert({
        where: { anilistId: anilistDetail.id },
        create: {
          anilistId: anilistDetail.id,
          title: anilistDetail.title,
          type: anilistDetail.countryOfOrigin === "KR" ? "MANHWA" : "MANGA",
          coverImage: anilistDetail.coverImage,
          totalChapters: resolvedTotalChapters,
          chapterNumberingSource: "official_en",
          countryOfOrigin: anilistDetail.countryOfOrigin || "KR",
          status: anilistDetail.status,
          contentRating: anilistDetail.contentRating,
          genres: anilistDetail.genres,
        },
        update: {
          title: anilistDetail.title,
          coverImage: anilistDetail.coverImage,
          totalChapters: resolvedTotalChapters,
          status: anilistDetail.status !== "RELEASING" ? anilistDetail.status : undefined,
          contentRating: anilistDetail.contentRating,
          genres: anilistDetail.genres,
        },
      });

      // Series links (prequel/sequel) refreshed on every catalog run.
      await saveMediaRelations(media.id, anilistDetail.relations);

      // Resolve Fandom Wiki fresh on every sync. Wiki resolution can improve
      // (new disambiguation rules, wikis being created/moved), so the result
      // must never be frozen in the database.
      const wikiSubdomain = await resolveFandomWikiSubdomain(
        anilistDetail.title,
        mediaTitleForms(anilistDetail),
        anilistDetail.characters?.length ?? 0,
      );
      if (wikiSubdomain) {
        addLog(`Fandom wiki: "${wikiSubdomain}" untuk ${anilistDetail.title}`);
        // Persist resolved host (plan 1.2) so audits need no cache file.
        // Only where null; hub targets keep the `host#Page` form so audits
        // can still tell dedicated from hub without the cache file.
        await prisma.media.updateMany({
          where: { id: media.id, wikiHost: null },
          data: {
            wikiHost: formatWikiHost(wikiSubdomain),
            wikiLicense: "CC-BY-SA-3.0",
          },
        });
      }

      // Full-refresh roster sync: every catalog run rebuilds this series'
      // roster from the sources and removes rows that no source backs anymore.
      // Characters pulled in by a previously mis-resolved wiki (e.g. Bastard
      // holding the whole "Bastard!!" manga cast) are deleted here instead of
      // persisting forever; the lore sync then re-extracts whoever remains, so
      // there is no "already synced → skip" shortcut anywhere in the pipeline.
      const staleIdsBefore = new Set(
        (await prisma.character.findMany({ where: { mediaId: media.id }, select: { id: true } })).map((c) => c.id),
      );
      const keepCharacterIds = new Set<string>();
      const markKept = (id: string) => {
        keepCharacterIds.add(id);
        staleIdsBefore.delete(id);
      };

      // Build character list from AniList, fallback to Fandom Category:Characters
      let charactersToSync: Array<{
        name: string;
        aliases: string[];
        imageUrl: string;
        role?: string;
        provSource?: ProvenanceSource;
      }> = [];

      if (anilistDetail.characters && anilistDetail.characters.length > 0) {
        charactersToSync = anilistDetail.characters.map((c) => ({
          ...c,
          aliases: [...(c.aliases || [])],
          provSource: "anilist" as ProvenanceSource,
        }));
      }

      // Merge in additional cast members from Fandom Wiki if available
      let fandomRosterComplete = !wikiSubdomain;
      if (wikiSubdomain) {
        try {
          const fandomChars = await fetchFandomCategoryCharactersPaginated(wikiSubdomain, 500);
          if (fandomChars.length > 0) {
            addLog(`Ditemukan ${fandomChars.length} karakter dari Fandom Category:Characters (${wikiSubdomain}).`);
          }
          for (const fc of fandomChars) {
            const matchIndex = charactersToSync.findIndex((c) =>
              shouldMergeCharacters(c.name, fc.name) !== null ||
              canonicalizeName(c.name) === canonicalizeName(fc.name)
            );
            if (matchIndex >= 0) {
              const matched = charactersToSync[matchIndex];
              if (isBrokenImageUrl(matched.imageUrl) && fc.imageUrl) {
                matched.imageUrl = fc.imageUrl;
              }
              if (!matched.aliases.includes(fc.name)) {
                matched.aliases.push(fc.name);
              }
            } else {
              charactersToSync.push({
                name: fc.name,
                aliases: [],
                imageUrl: fc.imageUrl,
                role: charactersToSync.length === 0 ? "MAIN" : "SUPPORTING",
                provSource: "fandom",
              });
            }
          }
        } catch (e: unknown) {
          if (e instanceof FandomTransientError) {
            fandomRosterComplete = false;
            addLog(`[FANDOM-DEGRADED] ${anilistDetail.title}: ${e.message}. Roster lama tidak akan dipurge.`);
          } else {
            addLog(`Gagal mengambil karakter Fandom: ${e instanceof Error ? e.message : String(e)}`);
          }
        }
      }

      // Fallback: no Fandom wiki (or it yielded no cast) → Wikipedia / Kitsu.
      // This is what lets licensed manhwa and small manga still get a cast.
      // Bangumi is wired ONLY for media with zero existing characters
      // (followup B1): its names are native-script, so letting it seed a
      // populated roster would duplicate the Latin cast. Never global.
      if (charactersToSync.length === 0) {
        try {
          const altRoster = await fetchAltCharacterRoster(
            anilistDetail.title,
            mediaTitleForms(anilistDetail),
            anilistDetail.countryOfOrigin === "KR" ? "MANHWA" : "MANGA",
            40,
            {
              mediaCharCount: staleIdsBefore.size,
              ...(staleIdsBefore.size === 0 ? { sources: ["bangumi"] as const } : {}),
            },
          );
          if (altRoster.length > 0) {
            addLog(`Sumber alternatif: ditemukan ${altRoster.length} karakter untuk ${anilistDetail.title}.`);
            for (const rc of altRoster) {
              charactersToSync.push({
                name: rc.name,
                aliases: rc.aliases,
                imageUrl: rc.imageUrl,
                role: charactersToSync.length === 0 ? "MAIN" : "SUPPORTING",
                provSource: rc.source as ProvenanceSource,
              });
            }
          }
        } catch (e) {
          addLog(`Gagal mengambil karakter dari sumber alternatif: ${(e as Error).message}`);
        }
      }

      // Normalize incoming names (collapse whitespace) so "Hades " etc.
      // never create a second row next to "Hades". Meta/navigation wiki
      // pages and placeholder names ("???", "Character 1 (needs review)")
      // are filtered here — the single choke point for every roster source.
      charactersToSync = charactersToSync
        .map((c) => ({ ...c, name: normalizeName(c.name) }))
        .filter((c) => c.name.length > 0 && !isMetaPageName(c.name) && !isPlaceholderName(c.name));

      // Upsert characters with live images
      // First, calculate estimated introduction chapters based on role and order
      const mainChars = charactersToSync.filter((c) => c.role === "MAIN");
      const supportingChars = charactersToSync.filter((c) => c.role !== "MAIN");
      const totalChapters = resolvedTotalChapters;

      // Estimate introduction chapter: MAIN = 1, SUPPORTING distributed across early chapters
      const charIntroMap = new Map<string, number>();
      for (const c of mainChars) {
        charIntroMap.set(c.name, 1);
      }
      // Distribute supporting characters: first supporting ~ch 5-10, then spaced out
      for (let i = 0; i < supportingChars.length; i++) {
        const estimatedCh = Math.min(Math.max(5, Math.round((i + 1) * (totalChapters / (supportingChars.length + 1)))), totalChapters - 5);
        charIntroMap.set(supportingChars[i].name, estimatedCh);
      }

      // Load existing characters once for conservative dedup (prevents
      // AniList romanization variants like "Dok-Ja Kim" duplicating "Kim Dokja").
      const dbChars = await prisma.character.findMany({
        where: { mediaId: media.id },
        select: { id: true, name: true, aliases: true, imageUrl: true, introducedAtChapter: true, lastAppearanceChapter: true, debutKnown: true, isProtagonist: true },
      });

      // Resolve missing portraits + debut chapters in parallel BEFORE the DB loop.
      const resolvedImages: (string | null)[] = new Array(charactersToSync.length).fill(null);
      const resolvedImageSources: (ProvenanceSource | null)[] = new Array(charactersToSync.length).fill(null);
      const resolvedDebuts: (number | null)[] = new Array(charactersToSync.length).fill(null);
      const resolvedLastAppearances: (number | null)[] = new Array(charactersToSync.length).fill(null);
      const existingByCandIdx = charactersToSync.map((c) => {
        const exact = dbChars.find((d) => d.name === c.name) ?? null;
        if (exact) return exact;
        return dbChars.find((d) => shouldMergeCharacters(c.name, d.name) !== null) ?? null;
      });
      if (wikiSubdomain) {
        const IMG_CONCURRENCY = 6;
        for (let i = 0; i < charactersToSync.length; i += IMG_CONCURRENCY) {
          const batch = charactersToSync.slice(i, i + IMG_CONCURRENCY);
          const imgResults = await Promise.allSettled(
            batch.map((c, j) => {
              const ex = existingByCandIdx[i + j];
              const needImg = isBrokenImageUrl(c.imageUrl) && (!ex || isBrokenImageUrl(ex.imageUrl));
              return needImg ? fetchCharacterImage(wikiSubdomain, c.name, c.aliases) : Promise.resolve(null);
            })
          );
          // Re-read the timeline even when `debutKnown` is already true: a
          // wrong value written by an older parser would otherwise never be
          // corrected, and `lastAppearanceChapter` is usually still missing.
          // ponytail: one cached wikitext fetch per character per TTL.
          const timelineResults = await Promise.allSettled(
            batch.map((c) => fetchCharacterTimeline(wikiSubdomain, c.name, c.aliases)),
          );
          imgResults.forEach((r, j) => {
            if (r.status === "fulfilled" && r.value) {
              resolvedImages[i + j] = r.value;
              resolvedImageSources[i + j] = "fandom";
            }
          });
          timelineResults.forEach((r, j) => {
            if (r.status === "fulfilled" && r.value && typeof r.value === "object") {
              const res = r.value as { debut: number | null; lastAppearance: number | null };
              if (typeof res.debut === "number" && res.debut >= 1 && res.debut <= totalChapters) {
                resolvedDebuts[i + j] = res.debut;
              }
              if (typeof res.lastAppearance === "number" && res.lastAppearance >= 1 && res.lastAppearance <= totalChapters) {
                resolvedLastAppearances[i + j] = res.lastAppearance;
              }
            }
          });
        }
      }

      // Secondary portrait fallback (Kitsu + MAL/Tenrai/jikan-edge) when AniList & Fandom still leave empty portraits.
      const stillMissingImage = charactersToSync.some((c, i) => {
        const ex = existingByCandIdx[i];
        return isBrokenImageUrl(c.imageUrl) && (!ex || isBrokenImageUrl(ex.imageUrl)) && !resolvedImages[i];
      });
      if (stillMissingImage) {
        try {
          const altRoster = await fetchAltCharacterRoster(
            anilistDetail.title,
            mediaTitleForms(anilistDetail),
            anilistDetail.countryOfOrigin === "KR" ? "MANHWA" : "MANGA",
            100,
            { mediaCharCount: staleIdsBefore.size },
          );
          const altPool = altRoster.map((rc, index) => ({ id: String(index), name: rc.name, aliases: rc.aliases }));
          for (let i = 0; i < charactersToSync.length; i++) {
            if (!isBrokenImageUrl(charactersToSync[i].imageUrl) || resolvedImages[i]) continue;
            const hit = resolveCharacterName(charactersToSync[i].name, altPool);
            if (hit !== null && altRoster[Number(hit)].imageUrl) {
              resolvedImages[i] = altRoster[Number(hit)].imageUrl;
              resolvedImageSources[i] = altRoster[Number(hit)].source as ProvenanceSource;
            }
          }
        } catch {
          // non-fatal
        }
      }

      const primaryMainName = mainChars[0]?.name ?? null;
      for (let idx = 0; idx < charactersToSync.length; idx++) {
        const c = charactersToSync[idx];
        let finalImage = c.imageUrl;

        // Fetch Fandom / alt image if AniList image broken/missing
        if (isBrokenImageUrl(finalImage) && resolvedImages[idx]) {
          finalImage = resolvedImages[idx]!;
        }

        const verifiedDebut = resolvedDebuts[idx];
        const estimatedIntro = verifiedDebut ?? (charIntroMap.get(c.name) || 1);
        const existing = existingByCandIdx[idx];
        const isPrimaryMain = primaryMainName !== null && c.name === primaryMainName;

        // Every sync overwrites the row's mutable fields from the fresh source
        // data — nothing is skipped because it "was synced before". Matching
        // rows are also marked as kept so the stale-row purge below knows this
        // row is backed by a current source.
        if (existing) {
          markKept(existing.id);
          const aliasSet = new Set([...existing.aliases, ...c.aliases]);
          if (c.name !== existing.name) aliasSet.add(c.name);
          const nextAliases = Array.from(aliasSet).filter((a) => a !== existing.name);
          const nextImage = finalImage || existing.imageUrl;
          const nextDebutKnown = existing.debutKnown || verifiedDebut !== null;
          const nextIntro = verifiedDebut !== null
            ? verifiedDebut
            : existing.debutKnown
              ? existing.introducedAtChapter
              : Math.max(1, Math.min(estimatedIntro, totalChapters));
          const candidateLast =
            resolvedLastAppearances[idx] !== null
              ? resolvedLastAppearances[idx]
              : existing.lastAppearanceChapter;
          const nextLastAppearance = lastAppearanceAfterDebut(nextIntro, candidateLast);
          const nextProto = primaryMainName !== null ? isPrimaryMain : existing.isProtagonist;
          const imageChanged = nextImage !== existing.imageUrl;
          if (
            imageChanged ||
            nextAliases.length !== existing.aliases.length ||
            nextIntro !== existing.introducedAtChapter ||
            nextLastAppearance !== existing.lastAppearanceChapter ||
            nextDebutKnown !== existing.debutKnown ||
            nextProto !== existing.isProtagonist
          ) {
            await prisma.character.update({
              where: { id: existing.id },
              data: {
                imageUrl: nextImage,
                aliases: nextAliases,
                introducedAtChapter: nextIntro,
                lastAppearanceChapter: nextLastAppearance,
                debutKnown: nextDebutKnown,
                isProtagonist: nextProto,
              },
            });
            existing.imageUrl = nextImage;
            existing.aliases = nextAliases;
            existing.introducedAtChapter = nextIntro;
            existing.lastAppearanceChapter = nextLastAppearance;
            existing.debutKnown = nextDebutKnown;
            existing.isProtagonist = nextProto;
            // Provenance (plan 1.1): only when this sync actually changed the row.
            const provSrc = c.provSource ?? "anilist";
            await recordProvenance(existing.id, provSrc, "roster");
            if (imageChanged && nextImage) {
              const imgSrc =
                isBrokenImageUrl(c.imageUrl) && resolvedImages[idx]
                  ? resolvedImageSources[idx] ?? provSrc
                  : provSrc;
              await recordProvenance(existing.id, imgSrc, "image");
            }
            if (verifiedDebut !== null) {
              await recordProvenance(existing.id, "fandom", "debut");
            }
            if (resolvedLastAppearances[idx] !== null) {
              await recordProvenance(existing.id, "fandom", "lastAppearance");
            }
          }
        } else {
          const created = await prisma.character.create({
            data: {
              mediaId: media.id,
              name: c.name,
              aliases: c.aliases,
              imageUrl: finalImage || "",
              introducedAtChapter: estimatedIntro,
              lastAppearanceChapter: lastAppearanceAfterDebut(
                estimatedIntro,
                resolvedLastAppearances[idx] ?? null,
              ),
              debutKnown: verifiedDebut !== null,
              isProtagonist: isPrimaryMain,
            },
          });
          dbChars.push({
            id: created.id,
            name: created.name,
            aliases: created.aliases,
            imageUrl: created.imageUrl,
            introducedAtChapter: created.introducedAtChapter,
            lastAppearanceChapter: created.lastAppearanceChapter,
            debutKnown: created.debutKnown,
            isProtagonist: created.isProtagonist,
          });
          // Provenance (plan 1.1): roster/image/chapter source for the new row.
          const provSrc = c.provSource ?? "anilist";
          await recordProvenance(created.id, provSrc, "roster");
          if (finalImage) {
            const imgSrc =
              isBrokenImageUrl(c.imageUrl) && resolvedImages[idx]
                ? resolvedImageSources[idx] ?? provSrc
                : provSrc;
            await recordProvenance(created.id, imgSrc, "image");
          }
          if (verifiedDebut !== null) {
            await recordProvenance(created.id, "fandom", "debut");
          }
          if (resolvedLastAppearances[idx] !== null) {
            await recordProvenance(created.id, "fandom", "lastAppearance");
          }
        }
      }

      if (primaryMainName !== null) {
        const mainCharRow = dbChars.find((d) => d.name === primaryMainName);
        if (mainCharRow) {
          await prisma.character.updateMany({
            where: { mediaId: media.id, isProtagonist: true, id: { not: mainCharRow.id } },
            data: { isProtagonist: false },
          });
        }
      }

      addLog(`Katalog ${anilistDetail.title} berhasil disinkronkan (${charactersToSync.length} karakter).`);

      // Purge rows no current source backs (mis-resolved wiki leftovers, cast
      // removals), EXCEPT lore-bearing rows (hardening C1): a rename/merge in
      // the source must not cascade-delete descriptions, statuses, faction
      // memberships, or relations — those are kept for manual review.
      // Guard (A1): an empty cast from every source is treated as a source
      // failure, not as "series has no characters" — keep the old roster.
      // A Fandom transient failure (429/5xx/network) leaves the merged roster
      // incomplete. AniList alone would look like the full cast and trigger a
      // mass purge of Fandom-sourced characters, so keep every old row.
      const fandomRosterFailed = Boolean(wikiSubdomain && !fandomRosterComplete);
      const staleIds = Array.from(staleIdsBefore);
      if (shouldPurgeStaleCast(charactersToSync.length, staleIds.length, fandomRosterFailed)) {
        const staleChars = await prisma.character.findMany({
          where: { id: { in: staleIds } },
          select: {
            id: true,
            name: true,
            descriptions: { select: { id: true }, take: 1 },
            statuses: { select: { id: true }, take: 1 },
            factionMemberships: { select: { characterId: true }, take: 1 },
            sourceRelations: { select: { id: true }, take: 1 },
            targetRelations: { select: { id: true }, take: 1 },
          },
        });
        const loreIds = new Set(
          staleChars
            .filter(
              (c) =>
                c.descriptions.length > 0 ||
                c.statuses.length > 0 ||
                c.factionMemberships.length > 0 ||
                c.sourceRelations.length > 0 ||
                c.targetRelations.length > 0,
            )
            .map((c) => c.id),
        );
        const { purge, keep } = splitStaleByLore(staleChars, loreIds);
        if (keep.length > 0) {
          addLog(`[PURGE-KEEP-LORE] ${anilistDetail.title}: ${keep.length} karakter ber-lore dipertahankan: ${keep.map((c) => c.name).slice(0, 8).join(", ")}${keep.length > 8 ? ", …" : ""}`);
        }
        if (purge.length > 0) {
          await prisma.character.deleteMany({ where: { id: { in: purge.map((c) => c.id) } } });
          addLog(`Membersihkan ${purge.length} karakter usang dari ${anilistDetail.title}: ${purge.map((c) => c.name).slice(0, 8).join(", ")}${purge.length > 8 ? ", …" : ""}`);
        }
      } else if (staleIds.length > 0) {
        addLog(fandomRosterFailed
          ? `[PURGE-SKIP] ${anilistDetail.title}: roster Fandom gagal/di-cooldown, ${staleIds.length} karakter dipertahankan`
          : `[PURGE-SKIP] ${anilistDetail.title}: cast kosong dari semua sumber, ${staleIds.length} karakter dipertahankan untuk review`);
      }

      // Align existing relationships so no edge appears before both endpoints debuted.
      const remainingChars = await prisma.character.findMany({
        where: { mediaId: media.id },
        select: { id: true, introducedAtChapter: true },
      });
      const introById = new Map(remainingChars.map((c) => [c.id, c.introducedAtChapter]));
      const existingRels = await prisma.relationship.findMany({
        where: { mediaId: media.id },
        select: { id: true, sourceCharacterId: true, targetCharacterId: true, validFrom: true },
      });
      const updatesByValidFrom = new Map<number, string[]>();
      for (const r of existingRels) {
        const need = Math.max(introById.get(r.sourceCharacterId) ?? 1, introById.get(r.targetCharacterId) ?? 1);
        if (r.validFrom < need) {
          const ids = updatesByValidFrom.get(need) ?? [];
          ids.push(r.id);
          updatesByValidFrom.set(need, ids);
        }
      }
      for (const [need, ids] of updatesByValidFrom) {
        await prisma.relationship.updateMany({ where: { id: { in: ids } }, data: { validFrom: need } });
      }

      globalState.completedSeries++;
      globalState.progress = Math.round((globalState.completedSeries / globalState.totalSeries) * 100);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      addLog(`Error pada seri ID ${target.anilistId}: ${msg}`);
      globalState.lastError = msg;
    }
  }

  if (cancelled || !isRunActive(runId)) {
    if (!cancelled) addLog("[Catalog Sync] Proses dibatalkan oleh pengguna.");
    return "cancelled";
  }
  addLog(
    targetAnilistId
      ? "[Catalog Sync] Sinkronisasi seri selesai!"
      : CATALOG_COMPLETE_LOG,
  );
  return "completed";
  } finally {
    await loreLock.release();
    await lock.release();
  }
}

// ---------------------------------------------------------------------------
// Tier 2: Lore Sync — AI-powered (Gemini/Groq), manual trigger only
// ---------------------------------------------------------------------------

/**
 * AI-powered lore extraction for a specific series or all series.
 * Reuses the exact CLI enrichMedia pipeline so admin runs keep append-only
 * writes, factions, NO-INFO/attempted-empty markers, debut rules, the
 * Unknown-status guard, and the shared call/attempt budget. CONSUMES AI TOKENS.
 */
async function runLoreSync(targetAnilistId?: number, batch?: number, runId = 0, charLimit?: number) {
  const lock = await acquireSyncLock(SYNC_LOCKS.LORE);
  if (!lock.acquired) {
    addLog("[Lore Sync] Dilewati: proses lore sync CLI/lain sedang memegang advisory lock PostgreSQL.");
    return;
  }

  await pruneSyncLogs();
  resetLlmRequestAttempts();
  resetLlmTimeouts();
  resetNetworkFailures();
  const maxLlmCalls = getLoreCallLimit();
  const maxLlmAttempts = getLoreAttemptLimit();
  setLlmAttemptLimit(maxLlmAttempts);
  globalState.networkFailures = 0;
  globalState.networkAborts = 0;
  globalState.llmAttempts = 0;
  globalState.llmTimeouts = 0;

  try {
    let configs: SeriesMapping[];
    if (targetAnilistId) {
      const media = await prisma.media.findFirst({
        where: { anilistId: targetAnilistId },
        select: { anilistId: true },
      });
      if (!media) throw new Error(`Media AniList ID ${targetAnilistId} tidak ditemukan di database`);
      configs = await buildSeriesConfigs(targetAnilistId);
    } else {
      const { selected, pendingCount } = await selectPendingLoreMedia(batch);
      if (batch && batch > 0) {
        addLog(`[Lore Sync] Batch otomatis: ${selected.length} seri dipilih dari ${pendingCount} seri tanpa lore nyata.`);
      }
      const built = await buildSeriesConfigs(undefined, selected.map((m) => m.anilistId));
      const byAnilistId = new Map(built.map((c) => [c.anilistId, c]));
      configs = selected
        .map((m) => byAnilistId.get(m.anilistId))
        .filter((c): c is SeriesMapping => !!c);
    }

    globalState.totalSeries = configs.length;
    globalState.completedSeries = 0;
    globalState.progress = 0;
    addLog(`[Lore Sync] Memulai ekstraksi lore AI untuk ${configs.length} seri (MEMAKAN TOKEN AI)...`);

    const budget: LlmBudget = { calls: 0, attempts: 0, exhausted: false };
    const limit = String(charLimit ?? getLoreCharLimit());
    let totalOk = 0;
    let totalFailed = 0;
    let totalSkipped = 0;
    let networkAborts = 0;

    for (let sIdx = 0; sIdx < configs.length; sIdx++) {
      if (!isRunActive(runId)) {
        addLog("[Lore Sync] Proses dibatalkan oleh pengguna.");
        break;
      }
      if (budget.exhausted) {
        addLog(
          `[BUDGET] Anggaran LLM tercapai (calls=${budget.calls}/${maxLlmCalls}, attempts=${budget.attempts ?? 0}/${maxLlmAttempts}) — run dihentikan.`,
        );
        break;
      }
      const config = configs[sIdx];
      globalState.currentSeries = config.title;
      globalState.currentCharacter = "";
      try {
        const stats = await enrichMedia(config, {
          onlyMissingLore: !targetAnilistId,
          resume: Boolean(targetAnilistId),
          limit,
          maxLlmCalls,
          maxLlmAttempts,
          budget,
          log: (msg) => addLog(msg),
          onCharacter: (name) => {
            globalState.currentCharacter = name;
          },
          isCancelled: () => !isRunActive(runId),
        });
        totalOk += stats.ok;
        totalFailed += stats.failed;
        totalSkipped += stats.skipped;
      } catch (err) {
        if (isNetworkAbortError(err)) {
          networkAborts++;
          globalState.networkAborts = networkAborts;
          addLog(
            `[ABORT-NETWORK] ${getConsecutiveNetworkFailures()} kegagalan jaringan berturut-turut — run dihentikan.`,
          );
          break;
        }
        const msg = err instanceof Error ? err.message : String(err);
        addLog(`Error lore sync ${config.title}: ${msg}`);
        globalState.lastError = msg;
      }
      globalState.completedSeries++;
      globalState.progress = Math.round((globalState.completedSeries / globalState.totalSeries) * 100);
      globalState.networkFailures = getNetworkFailures();
      globalState.llmAttempts = getLlmRequestAttempts();
      globalState.llmTimeouts = getLlmTimeouts();
    }

    addLog(
      `[BATCH-SUMMARY] attempts=${budget.attempts ?? 0} ok=${totalOk} failed=${totalFailed} skip=${totalSkipped} timeouts=${getLlmTimeouts()} network_failures=${getNetworkFailures()} network_aborts=${networkAborts}`,
    );
    addLog("[Lore Sync] Ekstraksi lore selesai!");
  } finally {
    await lock.release();
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

type CatalogRunOutcome = "completed" | "cancelled" | "skipped" | "error";

function finishSync(runId: number, catalogOutcome?: CatalogRunOutcome) {
  // A stale run (cancelled, then replaced by a new one) must not touch state.
  if (runId !== control.activeRunId) return;
  const finishedAt = new Date().toISOString();
  const wasCancelled = control.cancelRequested;
  globalState.isRunning = false;
  globalState.cancelling = false;
  globalState.finishedAt = finishedAt;
  globalState.currentSeries = "";
  globalState.currentCharacter = "";
  globalState.networkFailures = getNetworkFailures();
  globalState.llmAttempts = getLlmRequestAttempts();
  globalState.llmTimeouts = getLlmTimeouts();
  if (catalogOutcome === undefined) {
    if (!wasCancelled) globalState.progress = 100;
  } else if (catalogOutcome === "completed") {
    globalState.progress = 100;
  }
  if (globalState.syncMode === "catalog") {
    if (catalogOutcome === "completed") globalState.lastCatalogSync = finishedAt;
  } else if (globalState.syncMode === "lore") {
    globalState.lastLoreSync = finishedAt;
  }
  globalState.syncMode = null;
  control.cancelRequested = false;
}

/**
 * Stop the running catalog/lore sync. The loop breaks after the current item
 * (one series or one character) finishes, so no partial write is left behind.
 */
export function stopBackgroundSync(): { stopped: boolean; message: string } {
  if (!globalState.isRunning) {
    return { stopped: false, message: "Tidak ada sinkronisasi yang sedang berjalan." };
  }
  if (globalState.cancelling) {
    return { stopped: true, message: "Pembatalan sedang diproses..." };
  }
  control.cancelRequested = true;
  globalState.cancelling = true;
  addLog(`[Sync] Permintaan berhenti diterima — menghentikan ${globalState.syncMode} sync setelah langkah ini.`);
  return { stopped: true, message: "Sinkronisasi dihentikan. Menunggu langkah terakhir selesai." };
}

function startCatalogSyncInternal(
  targetAnilistId?: number,
  onFinished?: (outcome: CatalogRunOutcome) => void,
): { started: boolean; message: string } {
  if (globalState.isRunning) {
    return {
      started: false,
      message: `Sinkronisasi sedang berjalan (${globalState.syncMode}, ${globalState.progress}%)`,
    };
  }

  control.cancelRequested = false;
  const runId = ++control.activeRunId;
  clearLogs();
  globalState.isRunning = true;
  globalState.cancelling = false;
  globalState.syncMode = "catalog";
  globalState.startedAt = new Date().toISOString();
  globalState.finishedAt = null;
  globalState.progress = 0;
  globalState.lastError = null;

  setImmediate(() => {
    let outcome: CatalogRunOutcome = "error";
    runCatalogSync(targetAnilistId, runId)
      .then((result) => {
        outcome = result;
      })
      .catch((err) => {
        console.error("Catalog sync fatal error:", err);
        globalState.lastError = err.message;
        outcome = "error";
      })
      .finally(() => {
        finishSync(runId, outcome);
        onFinished?.(outcome);
      });
  });

  return { started: true, message: "Catalog sync dimulai (tanpa AI, cached)." };
}

/**
 * Start Tier 1 catalog sync (NO AI, cached API calls only).
 * Safe to run automatically — zero token cost.
 */
export function startCatalogSync(targetAnilistId?: number): { started: boolean; message: string } {
  return startCatalogSyncInternal(targetAnilistId);
}

/**
 * Start Tier 2 lore sync (AI-powered — CONSUMES TOKENS).
 * Only triggered manually via API. Not run by background daemon.
 */
export function startLoreSync(
  targetAnilistId?: number,
  opts?: { batch?: number; charLimit?: number },
): { started: boolean; message: string; batch?: number; charLimit?: number } {
  if (globalState.isRunning) {
    return {
      started: false,
      message: `Sinkronisasi sedang berjalan (${globalState.syncMode}, ${globalState.progress}%)`,
    };
  }

  control.cancelRequested = false;
  const runId = ++control.activeRunId;
  clearLogs();
  globalState.isRunning = true;
  globalState.cancelling = false;
  globalState.syncMode = "lore";
  globalState.startedAt = new Date().toISOString();
  globalState.finishedAt = null;
  globalState.progress = 0;
  globalState.lastError = null;
  globalState.networkFailures = 0;
  globalState.networkAborts = 0;
  globalState.llmAttempts = 0;
  globalState.llmTimeouts = 0;

  setImmediate(() => {
    runLoreSync(targetAnilistId, opts?.batch, runId, opts?.charLimit)
      .then(() => finishSync(runId))
      .catch((err) => {
        console.error("Lore sync fatal error:", err);
        globalState.lastError = err.message;
        finishSync(runId);
      });
  });

    return {
      started: true,
      message: "Lore sync dimulai (AI-powered, memakan token).",
      batch: opts?.batch,
      charLimit: opts?.charLimit ?? getLoreCharLimit(),
    };
}

/** @deprecated Use startCatalogSync instead. Kept for backward compatibility. */
export function startBackgroundSync(targetAnilistId?: number): { started: boolean; message: string } {
  return startCatalogSync(targetAnilistId);
}

// ---------------------------------------------------------------------------
// Background Daemon — runs Tier 1 (catalog) automatically + Tier 2 (lore) optionally
// ---------------------------------------------------------------------------

export const CATALOG_BOOT_DELAY_MS = 8_000;
export const CATALOG_LORE_DEFER_MS = 5 * 60_000;
export const CATALOG_COMPLETE_LOG = "[Catalog Sync] Sinkronisasi katalog selesai!";
const MAX_TIMEOUT_MS = 2_147_483_647;

/**
 * Delay until the next automatic full catalog sync, anchored to the last
 * completed run rather than process boot so restarts and long sweeps never
 * immediately loop back into a fresh full catalog run.
 */
export function computeNextCatalogDelayMs(opts: {
  intervalHours: number;
  lastCompletedAtMs: number | null;
  nowMs: number;
  bootDelayMs?: number;
}): number {
  const bootDelayMs = opts.bootDelayMs ?? CATALOG_BOOT_DELAY_MS;
  const intervalMs = opts.intervalHours * 60 * 60 * 1000;
  if (!opts.lastCompletedAtMs || !Number.isFinite(opts.lastCompletedAtMs)) {
    return bootDelayMs;
  }
  const elapsed = opts.nowMs - opts.lastCompletedAtMs;
  if (elapsed < 0) return intervalMs;
  return Math.max(bootDelayMs, intervalMs - elapsed);
}

async function getLastCatalogCompletedAtMs(): Promise<number | null> {
  const row = await prisma.syncLog.findFirst({
    where: { mode: "catalog", message: CATALOG_COMPLETE_LOG },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  return row ? row.createdAt.getTime() : null;
}

let daemonStarted = false;

/**
 * Background daemon that auto-runs catalog sync on startup (only if overdue)
 * and again `CATALOG_SYNC_INTERVAL_HOURS` after the last run finishes.
 * Tier 1 (catalog sync) always runs — NO AI token consumption.
 * Tier 2 (lore sync) runs only if ENABLE_AUTO_LORE_SYNC="true" — CONSUMES AI TOKENS.
 */
export function initBackgroundDaemon(intervalHours = 6) {
  if (daemonStarted) return;
  daemonStarted = true;

  const autoLoreSync = process.env.ENABLE_AUTO_LORE_SYNC === "true";
  // Catalog interval: env overrides param (both callers). Default 6h kept for
  // API compat; .env sets 48 — a full run sweeps every series in DB, so 6h
  // re-writes most rows long before upstream caches (6-12h TTLs) change.
  const catalogEnvHours = parseInt(process.env.CATALOG_SYNC_INTERVAL_HOURS || "", 10);
  const catalogIntervalHours =
    Number.isFinite(catalogEnvHours) && catalogEnvHours > 0 ? catalogEnvHours : intervalHours;
  const catalogIntervalMs = catalogIntervalHours * 60 * 60 * 1000;
  const loreIntervalHours = parseInt(process.env.LORE_SYNC_INTERVAL_HOURS || "168", 10);
  // Token-bounded automatic cycles: 0 = no batch limit (full run).
  const loreBatch = parseInt(process.env.LORE_SYNC_BATCH || "0", 10);

  addLog(
    `Background daemon aktif (catalog interval: ${catalogIntervalHours} jam setelah selesai). Tier 1 tanpa AI.` +
      (autoLoreSync
        ? ` Lore sync otomatis AKTIF setiap ${loreIntervalHours} jam` +
          ` (batch ${loreBatch > 0 ? `${loreBatch} seri` : "semua seri"}, langsung terbit; MEMAKAN TOKEN AI).`
        : " Lore sync manual (via admin panel)."),
  );

  // Schedule next run relative to last completed full sync (persisted in SyncLog)
  // and defer while lore/catalog jobs hold advisory locks so shared Fandom limits stay clear.
  let catalogTimer: ReturnType<typeof setTimeout> | null = null;
  const scheduleCatalog = (delayMs: number) => {
    if (catalogTimer) clearTimeout(catalogTimer);
    catalogTimer = setTimeout(() => {
      void runScheduledCatalog();
    }, Math.min(Math.max(0, delayMs), MAX_TIMEOUT_MS));
  };

  const runScheduledCatalog = async () => {
    try {
      if (globalState.isRunning) {
        scheduleCatalog(CATALOG_LORE_DEFER_MS);
        return;
      }
      const lastCompletedAtMs = await getLastCatalogCompletedAtMs();
      const remainingMs = computeNextCatalogDelayMs({
        intervalHours: catalogIntervalHours,
        lastCompletedAtMs,
        nowMs: Date.now(),
        bootDelayMs: 0,
      });
      if (remainingMs > 0) {
        addLog(
          `[Catalog Sync] Otomatis ditunda ${Math.round(remainingMs / 60_000)} menit (baru selesai dalam <${catalogIntervalHours} jam).`,
        );
        scheduleCatalog(remainingMs);
        return;
      }
      if (await isSyncLockHeld(SYNC_LOCKS.LORE)) {
        addLog(
          `[Catalog Sync] Otomatis ditunda ${Math.round(CATALOG_LORE_DEFER_MS / 60_000)} menit: lore sync/batch chain sedang memegang advisory lock.`,
        );
        scheduleCatalog(CATALOG_LORE_DEFER_MS);
        return;
      }
      if (await isSyncLockHeld(SYNC_LOCKS.CATALOG)) {
        addLog(
          `[Catalog Sync] Otomatis ditunda ${Math.round(CATALOG_LORE_DEFER_MS / 60_000)} menit: catalog sync lain sedang memegang advisory lock.`,
        );
        scheduleCatalog(CATALOG_LORE_DEFER_MS);
        return;
      }
      addLog(`Menjalankan catalog sync otomatis (interval: ${catalogIntervalHours} jam setelah selesai)...`);
      const result = startCatalogSyncInternal(undefined, (outcome) => {
        if (outcome === "skipped") {
          addLog(
            `[Catalog Sync] Otomatis ditunda ${Math.round(CATALOG_LORE_DEFER_MS / 60_000)} menit: advisory lock diambil proses lain.`,
          );
          scheduleCatalog(CATALOG_LORE_DEFER_MS);
        } else {
          scheduleCatalog(catalogIntervalMs);
        }
      });
      if (!result.started) {
        scheduleCatalog(CATALOG_LORE_DEFER_MS);
      }
    } catch (err) {
      addLog(
        `[Catalog Sync] Penjadwalan otomatis gagal: ${err instanceof Error ? err.message : String(err)}. Coba lagi 5 menit.`,
      );
      scheduleCatalog(CATALOG_LORE_DEFER_MS);
    }
  };

  void (async () => {
    try {
      const lastCompletedAtMs = await getLastCatalogCompletedAtMs();
      const initialDelayMs = computeNextCatalogDelayMs({
        intervalHours: catalogIntervalHours,
        lastCompletedAtMs,
        nowMs: Date.now(),
      });
      if (initialDelayMs > CATALOG_BOOT_DELAY_MS) {
        addLog(
          `[Catalog Sync] Otomatis ditunda ${Math.round(initialDelayMs / 60_000)} menit (interval ${catalogIntervalHours} jam dari selesai terakhir).`,
        );
      }
      scheduleCatalog(initialDelayMs);
    } catch (err) {
      addLog(
        `[Catalog Sync] Gagal menentukan jadwal awal: ${err instanceof Error ? err.message : String(err)}. Coba lagi 5 menit.`,
      );
      scheduleCatalog(CATALOG_LORE_DEFER_MS);
    }
  })();

  // Periodic lore sync interval (Tier 2 — AI tokens, opt-in only)
  if (autoLoreSync) {
    // The first catalog sync runs for a long time, so wait for an idle window
    // instead of firing lore sync 30s in and silently skipping it.
    const runLoreWhenIdle = () => {
      if (globalState.isRunning) {
        setTimeout(runLoreWhenIdle, 60_000);
        return;
      }
      startLoreSync(undefined, { batch: loreBatch });
    };
    setTimeout(runLoreWhenIdle, 30_000);

    setInterval(() => {
      if (!globalState.isRunning) {
        addLog(`Menjalankan lore sync otomatis berkala (${loreIntervalHours} jam, AI-powered)...`);
        startLoreSync(undefined, { batch: loreBatch });
      }
    }, loreIntervalHours * 60 * 60 * 1000);
  }
}
