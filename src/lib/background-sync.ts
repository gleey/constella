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
  fetchCharacterWikitextSmart,
  cleanWikitextForLLM,
  resolveFandomWikiSubdomain,
  fetchCharacterImage,
  fetchFandomCategoryCharactersPaginated,
  parseInfoboxRelations,
  parseDebutFromWikitext,
  parseLastAppearanceFromWikitext,
  fetchCharacterTimeline,
  type WikiRelation,
} from "./fandom";
import { parseCharacterWikitext, type GeminiParsedCharacter, normalizeGeminiOutput, getGeminiModels } from "./gemini";
import { getAiProviders, getExtractionSettings } from "./ai-config";
import { resolveCharacterName, resolveNames } from "./name-resolution";
import { fetchAltCharacterText, fetchAltCharacterRoster } from "./alt-sources";
import { normalizeName, shouldMergeCharacters, canonicalizeName } from "./name-dedupe";
import { saveMediaRelations } from "./media-relations";
import { validateTemporalBounds } from "./temporal";
import { lastAppearanceAfterDebut } from "./character-timeline";
import { resolveTotalChapters } from "./chapter-count";
import { acquireSyncLock, SYNC_LOCKS } from "./sync-lock";
import { recordProvenance, type ProvenanceSource } from "./provenance";
import { isBrokenImageUrl } from "./auto-sync";
import { GoogleGenAI } from "@google/genai";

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
async function runCatalogSync(targetAnilistId?: number, runId = 0) {
  const lock = targetAnilistId
    ? { acquired: true, release: async () => {} }
    : await acquireSyncLock(SYNC_LOCKS.CATALOG);
  if (!lock.acquired) {
    addLog("[Catalog Sync] Dilewati: proses catalog sync CLI/lain sedang memegang advisory lock PostgreSQL.");
    return;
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

  for (let sIdx = 0; sIdx < targets.length; sIdx++) {
    if (!isRunActive(runId)) {
      addLog("[Catalog Sync] Proses dibatalkan oleh pengguna.");
      break;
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
        // Only where null; hub targets keep the `sub#Page` form so audits
        // can still tell dedicated from hub without the cache file.
        await prisma.media.updateMany({
          where: { id: media.id, wikiHost: null },
          data: {
            wikiHost: `${wikiSubdomain.trim()}.fandom.com`,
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
          addLog(`Gagal mengambil karakter Fandom: ${e instanceof Error ? e.message : String(e)}`);
        }
      }

      // Fallback: no Fandom wiki (or it yielded no cast) → Wikipedia / Kitsu.
      // This is what lets licensed manhwa and small manga still get a cast.
      if (charactersToSync.length === 0) {
        try {
          const altRoster = await fetchAltCharacterRoster(
            anilistDetail.title,
            mediaTitleForms(anilistDetail),
            anilistDetail.countryOfOrigin === "KR" ? "MANHWA" : "MANGA",
            40,
            { mediaCharCount: staleIdsBefore.size },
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
      // never create a second row next to "Hades".
      charactersToSync = charactersToSync
        .map((c) => ({ ...c, name: normalizeName(c.name) }))
        .filter((c) => c.name.length > 0);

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

      // Secondary portrait fallback (Kitsu + Jikan/MAL) when AniList & Fandom still leave empty portraits.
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
      // removals). Their lore (descriptions/statuses/memberships/relations)
      // cascades with them, so no foreign-series data survives a re-sync.
      const staleIds = Array.from(staleIdsBefore);
      if (staleIds.length > 0) {
        const staleNames = (
          await prisma.character.findMany({
            where: { id: { in: staleIds } },
            select: { name: true },
          })
        ).map((c) => c.name);
        await prisma.character.deleteMany({ where: { id: { in: staleIds } } });
        addLog(`Membersihkan ${staleIds.length} karakter usang dari ${anilistDetail.title}: ${staleNames.slice(0, 8).join(", ")}${staleNames.length > 8 ? ", …" : ""}`);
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

  addLog("[Catalog Sync] Sinkronisasi katalog selesai!");
  } finally {
    await lock.release();
  }
}

// ---------------------------------------------------------------------------
// Tier 2: Lore Sync — AI-powered (Gemini/Groq), manual trigger only
// ---------------------------------------------------------------------------

async function synthesizeLoreFallback(
  characterName: string,
  seriesTitle: string,
  totalChapters: number,
  allKnownCharacters: string[]
): Promise<GeminiParsedCharacter> {
  // Provider chain from /admin/settings (DB), env fallback — same source as ingest.
  const settings = await getExtractionSettings();
  const aiProviders = await getAiProviders();
  const geminiProvider = aiProviders.find((p) => p.key === "gemini" && p.enabled);
  const groqProvider = aiProviders.find((p) => p.key === "groq" && p.enabled);
  const apiKey = geminiProvider?.apiKey ?? null;
  const groqApiKey = groqProvider?.apiKey ?? null;
  const groqModels = groqProvider?.models ?? [];
  const groqBaseUrl = groqProvider?.baseUrl || "https://api.groq.com/openai/v1";

  const prompt = `You are an expert anime/manga/manhwa lore archivist.
Provide accurate, lore-grounded structured character data for:
Character: "${characterName}" from the series "${seriesTitle}" (Total chapters: ${totalChapters}).
Other major characters in this series include: ${allKnownCharacters.slice(0, 15).join(", ")}.

CRITICAL RULES:
- Every description must be ABOUT "${characterName}" ONLY. NEVER copy or paraphrase another character's description.
- If you do not know who "${characterName}" is in "${seriesTitle}", return an empty JSON object {} instead of inventing another character's lore.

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

  if (apiKey) {
    const ai = new GoogleGenAI({ apiKey });
    let synthTimeouts = 0;
    for (const model of geminiProvider?.models ?? getGeminiModels()) {
      try {
        const timeoutMs = settings.geminiTimeoutSec * 1000;
        const genPromise = ai.models.generateContent({
          model,
          contents: prompt,
          config: { temperature: settings.temperature, maxOutputTokens: settings.maxTokens },
        });
        const res = await Promise.race([
          genPromise,
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error(`Gemini timeout (${timeoutMs}ms)`)), timeoutMs)
          ),
        ]);
        const text = (res.text ?? "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "");
        const parsed = JSON.parse(text);
        return normalizeGeminiOutput(parsed, totalChapters);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(`[Gemini-Synth] Model ${model} gagal: ${msg}. Lanjut ke model berikutnya...`);
        // Try the remaining Gemini models before leaving the provider: quota
        // and timeouts are usually per model, not account-wide.
        if (msg.includes("timeout") || msg.includes("ETIMEDOUT")) {
          synthTimeouts += 1;
          if (synthTimeouts >= 3) {
            console.log(`[Gemini-Synth] 3 model timeout berturut-turut. Beralih ke Groq fallback...`);
            break;
          }
        }
      }
    }
  }

  // Groq model chain: try each model in order; continue on non-OK or error
  // (covers decommissioned models as well as rate limits).
  if (groqApiKey) {
    for (const groqModel of groqModels) {
      try {
        const groqRes = await fetch(`${groqBaseUrl.replace(/\/+$/, "")}/chat/completions`, {
          method: "POST",
          headers: {
            "Authorization": `Bearer ${groqApiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model: groqModel,
            messages: [
              { role: "system", content: "You are an expert anime/manga lore archivist. Return valid JSON only." },
              { role: "user", content: prompt },
            ],
            response_format: { type: "json_object" },
            temperature: settings.temperature,
            max_tokens: settings.maxTokens,
          }),
          // Previously unbounded: a hung Groq call stalled the whole sync run.
          signal: AbortSignal.timeout(settings.requestTimeoutSec * 1000),
        });

        if (groqRes.ok) {
          const data = await groqRes.json();
          const content = data.choices?.[0]?.message?.content || "{}";
          const parsed = JSON.parse(content);
          return normalizeGeminiOutput(parsed, totalChapters);
        }

        if (groqRes.status === 429) {
          const errJson = await groqRes.json().catch(() => ({}));
          const waitMatch = errJson?.error?.message?.match(/in (\d+(?:\.\d+)?s)/);
          const waitSec = waitMatch ? Math.ceil(parseFloat(waitMatch[1])) + 2 : 15;
          console.log(`[Groq-Synth] Model ${groqModel} rate-limited. Menunggu ${waitSec} detik...`);
          await new Promise((r) => setTimeout(r, waitSec * 1000));
          continue;
        }

        console.warn(`[Groq-Synth] Model ${groqModel} gagal (HTTP ${groqRes.status}). Lanjut ke model berikut...`);
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        console.warn(`[Groq-Synth] Model ${groqModel} error: ${msg}. Lanjut ke model berikut...`);
      }
    }
  }

  throw new Error(`Semua provider LLM gagal untuk sintesis ${characterName}`);
}

/**
 * AI-powered lore extraction for a specific series or all series.
 * Parses Fandom wikitext via Gemini/Groq for descriptions, relationships, statuses, factions.
 * CONSUMES AI TOKENS — only triggered manually via API.
 */
async function runLoreSync(targetAnilistId?: number, batch?: number, runId = 0) {
  const lock = targetAnilistId
    ? { acquired: true, release: async () => {} }
    : await acquireSyncLock(SYNC_LOCKS.LORE);
  if (!lock.acquired) {
    addLog("[Lore Sync] Dilewati: proses lore sync CLI/lain sedang memegang advisory lock PostgreSQL.");
    return;
  }

  await pruneSyncLogs();

  try {
  let mediaList: Array<{ id: string; anilistId: number; title: string; totalChapters: number; chapterNumberingSource: string; type: string }>;

  if (targetAnilistId) {
    const m = await prisma.media.findFirst({ where: { anilistId: targetAnilistId } });
    if (!m) throw new Error(`Media AniList ID ${targetAnilistId} tidak ditemukan di database`);
    mediaList = [m];
  } else if (batch && batch > 0) {
    // Automatic cycles take a small, token-bounded slice: series that have no
    // lore draft of any status yet. Skipping pending drafts too is what makes
    // the slice rotate — otherwise every weekly cycle re-picks the same first
    // titles and burns tokens on characters already waiting for review.
    const drafted = await prisma.draftIngestion.findMany({ select: { mediaId: true } });
    const draftedIds = new Set(drafted.map((d) => d.mediaId));
    const pending = await prisma.media.findMany({
      where: { characters: { some: {} } },
      orderBy: { title: "asc" },
    });
    mediaList = pending.filter((m) => !draftedIds.has(m.id)).slice(0, batch);
    addLog(`[Lore Sync] Batch otomatis: ${mediaList.length} seri dipilih dari ${pending.length - draftedIds.size} seri tanpa draft.`);
  } else {
    mediaList = await prisma.media.findMany();
  }

  globalState.totalSeries = mediaList.length;
  globalState.completedSeries = 0;
  globalState.progress = 0;

  addLog(`[Lore Sync] Memulai ekstraksi lore AI untuk ${mediaList.length} seri (MEMAKAN TOKEN AI)...`);

  for (let sIdx = 0; sIdx < mediaList.length; sIdx++) {
    if (!isRunActive(runId)) {
      addLog("[Lore Sync] Proses dibatalkan oleh pengguna.");
      break;
    }
    const media = mediaList[sIdx];
    globalState.currentSeries = media.title;
    addLog(`[${sIdx + 1}/${mediaList.length}] Lore sync: ${media.title}`);

    try {
      // AniList titles (romaji/english/synonyms) greatly improve wiki and
      // fallback-source matching, but the Media row only stores one title —
      // fetch the rest lazily (cached).
      let altSynonyms: string[] | null = null;
      const getAltSynonyms = async (): Promise<string[]> => {
        if (altSynonyms) return altSynonyms;
        try {
          const detail = await fetchMediaDetail(media.anilistId);
          altSynonyms = mediaTitleForms(detail);
        } catch {
          altSynonyms = [];
        }
        return altSynonyms;
      };

      // Resolve Fandom wiki
      const wikiSubdomain = await resolveFandomWikiSubdomain(media.title, await getAltSynonyms());
      if (wikiSubdomain) {
        await prisma.media.updateMany({
          where: { id: media.id, wikiHost: null },
          data: {
            wikiHost: `${wikiSubdomain.trim()}.fandom.com`,
            wikiLicense: "CC-BY-SA-3.0",
          },
        });
      }

      const dbCharacters = await prisma.character.findMany({ where: { mediaId: media.id } });
      const allNamesList = dbCharacters.map((c) => c.name);
      const factionRows = await prisma.faction.findMany({
        where: { mediaId: media.id },
        select: { id: true, name: true },
      });

      // Full re-extract on every run: lore from a previously mis-resolved wiki
      // (e.g. "Bastard!!" manga lore sitting on the Bastard manhwa) must be
      // replaced, not preserved. Old rows are deleted before new ones are
      // written, so a "synced before" state never causes a skip.
      const maxCharsToSync = targetAnilistId ? 15 : 6;
      const pendingChars = dbCharacters.slice(0, maxCharsToSync);

      if (pendingChars.length === 0) {
        addLog(`[SKIP] ${media.title} tidak punya karakter — jalankan catalog sync dulu.`);
        globalState.completedSeries++;
        globalState.progress = Math.round((globalState.completedSeries / globalState.totalSeries) * 100);
        continue;
      }
      addLog(`[Lore Sync] ${media.title}: mengekstrak lore untuk ${pendingChars.length} karakter.`);

      /**
       * Write one character's relationships. A re-sync overwrites rather than
       * stacks: any existing line of the same type on this unordered pair is
       * removed first, then the freshly parsed line is written.
       */
      const saveRelationships = async (
        sourceCharId: string,
        relations: Array<{
          targetName: string;
          relationType: string;
          validFrom?: number;
          validUntil?: number | null;
          isSensitive?: boolean;
        }>,
        introduced: number,
      ): Promise<number> => {
        let written = 0;
        for (const r of relations) {
          if (!r.targetName || !r.relationType) continue;
          const targetCharId = resolveCharacterName(r.targetName, dbCharacters);
          if (!targetCharId || targetCharId === sourceCharId) continue;
          const targetChar = dbCharacters.find((c) => c.id === targetCharId);

          const vFrom = Math.max(1, r.validFrom || introduced, introduced, targetChar?.introducedAtChapter ?? 1);
          const vUntil =
            r.validUntil !== null && r.validUntil !== undefined && r.validUntil > vFrom
              ? r.validUntil
              : null;
          try {
            validateTemporalBounds(vFrom, vUntil);
            await prisma.relationship.deleteMany({
              where: {
                mediaId: media.id,
                relationType: r.relationType,
                OR: [
                  { sourceCharacterId: sourceCharId, targetCharacterId: targetCharId },
                  { sourceCharacterId: targetCharId, targetCharacterId: sourceCharId },
                ],
              },
            });
            await prisma.relationship.create({
              data: {
                mediaId: media.id,
                sourceCharacterId: sourceCharId,
                targetCharacterId: targetCharId,
                relationType: r.relationType,
                validFrom: vFrom,
                validUntil: vUntil,
                isSensitive: Boolean(r.isSensitive),
              },
            });
            written++;
          } catch {}
        }
        return written;
      };

      /**
       * Review mode: park the AI parse in DraftIngestion instead of writing to
       * the active tables. An admin approves/rejects it from the dashboard, so
       * lore never goes live on the strength of the model alone.
       */
      const upsertLoreDraft = async (
        dbChar: { id: string; name: string },
        parsed: GeminiParsedCharacter,
        rawWikitext: string | null,
        source: ProvenanceSource,
      ): Promise<void> => {
        const { unresolvedNames } = resolveNames(parsed, dbCharacters, factionRows);
        const status = unresolvedNames.length > 0 ? "UNRESOLVED" : "PENDING";
        const existing = await prisma.draftIngestion.findFirst({
          where: {
            mediaId: media.id,
            characterName: dbChar.name,
            status: { in: ["APPROVED", "PENDING", "UNRESOLVED"] },
          },
          orderBy: { createdAt: "desc" },
        });
        if (existing?.status === "APPROVED") {
          addLog(`${dbChar.name}: draft sudah APPROVED — dilewati.`);
          return;
        }
        const data = { rawWikitext, parsedJson: parsed as object, status, unresolvedNames, source };
        if (existing) {
          await prisma.draftIngestion.update({ where: { id: existing.id }, data });
        } else {
          await prisma.draftIngestion.create({
            data: { mediaId: media.id, characterName: dbChar.name, ...data },
          });
        }
      };

      // Serialize relationship writes only: delete-then-create per pair would
      // race under concurrency (duplicate pair+type rows). LLM parses stay
      // parallel; these writes are fast DB ops.
      let relChain: Promise<unknown> = Promise.resolve();
      const withRelLock = <T>(fn: () => Promise<T>): Promise<T> => {
        const run = relChain.then(fn, fn);
        relChain = run.then(
          () => {},
          () => {},
        );
        return run;
      };

      const concurrency = getLoreSyncConcurrency();
      if (concurrency > 1) {
        addLog(`[Lore Sync] ${media.title}: ekstraksi paralel (konkurensi ${concurrency}). Set LORE_SYNC_CONCURRENCY=1 untuk sekuensial.`);
      }
      await runWithConcurrency(pendingChars, concurrency, async (dbChar) => {
        if (!isRunActive(runId)) return;
        globalState.currentCharacter = dbChar.name;
        try {

          // Fix broken character images while we're at it
          if (isBrokenImageUrl(dbChar.imageUrl) && wikiSubdomain) {
            try {
              const liveImg = await fetchCharacterImage(wikiSubdomain, dbChar.name, dbChar.aliases);
              if (liveImg) {
                await prisma.character.update({ where: { id: dbChar.id }, data: { imageUrl: liveImg } });
                dbChar.imageUrl = liveImg;
                await recordProvenance(dbChar.id, "fandom", "image");
              }
            } catch {}
          }

          let parsed: GeminiParsedCharacter | null = null;
          let wikiRes: { title: string; wikitext: string } | null = null;
          let parsedFromWiki = false;

          // Try Fandom wikitext → LLM parsing
          if (wikiSubdomain) {
            try {
              wikiRes = await fetchCharacterWikitextSmart(wikiSubdomain, dbChar.name, dbChar.aliases);
              if (wikiRes && wikiRes.wikitext.length > 400) {
                const cleaned = cleanWikitextForLLM(wikiRes.wikitext, (await getExtractionSettings()).promptChars);
                parsed = await parseCharacterWikitext(cleaned, dbChar.name, media.chapterNumberingSource, media.totalChapters);
                parsedFromWiki = parsed !== null;
              }
            } catch {
              // fallback
            }
          }

          // Deterministic infobox relations — free (no tokens) and they name real
          // relation types ("Father", "Spouse", "Enemy") between any two
          // characters, not just the protagonist. When the wiki states them they
          // replace the LLM's relationship guesses, so a pair is never written
          // twice under two different types.
          const infoboxRelations: WikiRelation[] = wikiRes ? parseInfoboxRelations(wikiRes.wikitext) : [];

          // Fallback source 2: Wikipedia / Kitsu text → same LLM parser.
          // Used when there is no Fandom wiki, or the wiki has no page for this
          // character. Keeping the same parser means temporal chapter-bounding is
          // enforced identically regardless of where the prose came from.
          let altSourceName: ProvenanceSource | null = null;
          if (!parsed) {
            try {
              const alt = await fetchAltCharacterText(
                media.title,
                dbChar.name,
                await getAltSynonyms(),
                media.type === "MANHWA" ? "MANHWA" : "MANGA",
              );
              if (alt && alt.text.length >= 200) {
                altSourceName = alt.source as ProvenanceSource;
                addLog(`[Lore Sync] ${dbChar.name}: memakai sumber alternatif (${alt.attribution}).`);
                const cleaned = cleanWikitextForLLM(alt.text, (await getExtractionSettings()).promptChars);
                parsed = await parseCharacterWikitext(
                  cleaned,
                  dbChar.name,
                  media.chapterNumberingSource,
                  media.totalChapters,
                );
              }
            } catch {
              // fall through to synthesis
            }
          }

          // Fallback: LLM synthesis without wikitext
          if (!parsed) {
            try {
              parsed = await synthesizeLoreFallback(dbChar.name, media.title, media.totalChapters, allNamesList);
            } catch (e: unknown) {
              addLog(`Sintesis lore dilewati untuk ${dbChar.name}: ${e instanceof Error ? e.message : String(e)}`);
            }
          }

          // Provenance source for everything this character parse produces (plan 1.3).
          const loreSource: ProvenanceSource = parsedFromWiki ? "fandom" : altSourceName ?? "synthesis";

          const sourcedDebut = wikiRes ? parseDebutFromWikitext(wikiRes.wikitext) : null;
          const verifiedDebut = sourcedDebut !== null && sourcedDebut <= media.totalChapters ? sourcedDebut : null;
          const sourcedLast = wikiRes ? parseLastAppearanceFromWikitext(wikiRes.wikitext) : null;
          const verifiedLast = sourcedLast !== null && sourcedLast <= media.totalChapters ? sourcedLast : null;
          const introduced = verifiedDebut ?? (parsed
            ? Math.min(Math.max(1, parsed.introducedAtChapter || 1), media.totalChapters)
            : dbChar.introducedAtChapter);

          // Review mode: AI output goes to the admin queue, not to the live graph.
          // Deterministic infobox relations are free and reliable, so when there is
          // no AI parse they still go straight to the graph below.
          if (process.env.LORE_SYNC_REVIEW === "true" && parsed) {
            // A parse skips human review only when it is grounded in this
            // character's own Fandom page and every character/faction it names
            // resolves against the database. Synthesized or ambiguous output
            // still goes to the draft queue.
            const { unresolvedNames } = resolveNames(
              { relationships: parsed.relationships ?? [], factions: parsed.factions ?? [] },
              dbCharacters,
              factionRows,
            );
            const verified =
              parsedFromWiki && unresolvedNames.length === 0 && (parsed.descriptions?.length ?? 0) > 0;

            if (verified) {
              addLog(`[Lore Auto-Approve] ${dbChar.name}: terverifikasi dari Fandom (${parsed.relationships?.length ?? 0} relasi) — langsung diterbitkan.`);
            } else {
              // Relationships auto-approve: written straight to the live graph
              // (saveRelationships dedupes per pair+type), never parked in a
              // draft. Wrong lines get fixed/deleted manually after the fact.
              // Only the remaining lore (descriptions/statuses/factions) goes
              // to the admin review queue.
              const relationsToWrite =
                (parsed.relationships?.length ?? 0) > 0
                  ? parsed.relationships
                  : infoboxRelations.map((r) => ({
                      targetName: r.targetName,
                      relationType: r.relationType,
                      validFrom: introduced,
                      validUntil: null as number | null,
                      isSensitive: r.isSensitive,
                    }));
              const relWritten =
                relationsToWrite.length > 0
                  ? await withRelLock(() => saveRelationships(dbChar.id, relationsToWrite, introduced))
                  : 0;
              if (relWritten > 0) {
                const relSource: ProvenanceSource =
                  (parsed.relationships?.length ?? 0) > 0 ? loreSource : "fandom";
                await recordProvenance(dbChar.id, relSource, "relationship");
              }

              const draftParsed: GeminiParsedCharacter = { ...parsed, relationships: [] };
              const hasOtherLore =
                (draftParsed.descriptions?.length ?? 0) > 0 ||
                (draftParsed.statuses?.length ?? 0) > 0 ||
                (draftParsed.factions?.length ?? 0) > 0;
              if (hasOtherLore) {
                await upsertLoreDraft(dbChar, draftParsed, wikiRes?.wikitext ?? null, loreSource);
              }
              addLog(
                `${dbChar.name}: ${relWritten} relasi auto-approve (langsung live)${
                  hasOtherLore
                    ? `, sisa lore masuk antrian review (${unresolvedNames.length} nama belum cocok)`
                    : ", tanpa draft"
                }.`,
              );
              await new Promise((r) => setTimeout(r, 2000));
              return;
            }
          }

          if (!parsed) {
            // No LLM parse, but the infobox still gave us real relations — write
            // those rather than skipping the character entirely. The infobox
            // timeline is written here too so it isn't gated behind AI output.
            if (verifiedDebut !== null || verifiedLast !== null) {
              const effectiveDebut = verifiedDebut ?? dbChar.introducedAtChapter;
              const effectiveLast = lastAppearanceAfterDebut(
                effectiveDebut,
                verifiedLast ?? dbChar.lastAppearanceChapter,
              );
              await prisma.character.update({
                where: { id: dbChar.id },
                data: {
                  ...(verifiedDebut !== null
                    ? { introducedAtChapter: verifiedDebut, debutKnown: true }
                    : {}),
                  ...(verifiedLast !== null || effectiveLast !== dbChar.lastAppearanceChapter
                    ? { lastAppearanceChapter: effectiveLast }
                    : {}),
                },
              });
              if (verifiedDebut !== null) {
                await recordProvenance(dbChar.id, "fandom", "debut");
              }
              if (verifiedLast !== null) {
                await recordProvenance(dbChar.id, "fandom", "lastAppearance");
              }
            }
            if (infoboxRelations.length > 0) {
              const written = await withRelLock(() => saveRelationships(dbChar.id, infoboxRelations, dbChar.introducedAtChapter));
              if (written > 0) {
                await recordProvenance(dbChar.id, "fandom", "relationship");
              }
              addLog(`${dbChar.name}: ${written} relasi infobox (tanpa parse LLM).`);
            }
            return;
          }

          const safeLast = lastAppearanceAfterDebut(
            introduced,
            verifiedLast ?? dbChar.lastAppearanceChapter,
          );

          // Save debut chapter + last appearance
          await prisma.character.update({
            where: { id: dbChar.id },
            data: {
              introducedAtChapter: introduced,
              ...(verifiedDebut !== null ? { debutKnown: true } : {}),
              ...(verifiedLast !== null || safeLast !== dbChar.lastAppearanceChapter
                ? { lastAppearanceChapter: safeLast }
                : {}),
            },
          });
          if (verifiedDebut !== null || parsedFromWiki) {
            await recordProvenance(dbChar.id, "fandom", "debut");
          }
          if (verifiedLast !== null) {
            await recordProvenance(dbChar.id, "fandom", "lastAppearance");
          }

          // Save Descriptions
          if (parsed.descriptions && parsed.descriptions.length > 0) {
            let descWritten = 0;
            await prisma.characterDescription.deleteMany({ where: { characterId: dbChar.id } });
            for (const d of parsed.descriptions) {
              const vFrom = Math.max(1, d.validFrom || introduced);
              const vUntil = d.validUntil !== null && d.validUntil > vFrom ? d.validUntil : null;
              // Guard against AI hallucination assigning another character's lore:
              // reject descriptions that explicitly start with a different character's full name.
              const startsWithOther = dbCharacters.some(o =>
                o.id !== dbChar.id && d.text.toLowerCase().startsWith(o.name.toLowerCase())
              );
              if (startsWithOther) {
                addLog(`[Lore Sync] Deskripsi ${dbChar.name} dibuang (teks milik karakter lain).`);
                continue;
              }
              try {
                validateTemporalBounds(vFrom, vUntil);
                await prisma.characterDescription.create({
                  data: {
                    characterId: dbChar.id,
                    text: d.text,
                    validFrom: vFrom,
                    validUntil: vUntil,
                    isSensitive: Boolean(d.isSensitive),
                  },
                });
                descWritten++;
              } catch {}
            }
            if (descWritten > 0) {
              await recordProvenance(dbChar.id, loreSource, "description");
            }
          }

          // Save Statuses
          if (parsed.statuses && parsed.statuses.length > 0) {
            let statusWritten = 0;
            await prisma.characterStatus.deleteMany({ where: { characterId: dbChar.id } });
            for (const s of parsed.statuses) {
              const vFrom = Math.max(1, s.validFrom || introduced);
              const vUntil = s.validUntil !== null && s.validUntil > vFrom ? s.validUntil : null;
              try {
                validateTemporalBounds(vFrom, vUntil);
                await prisma.characterStatus.create({
                  data: {
                    characterId: dbChar.id,
                    status: s.status || "Alive",
                    validFrom: vFrom,
                    validUntil: vUntil,
                    isSensitive: Boolean(s.isSensitive),
                  },
                });
                statusWritten++;
              } catch {}
            }
            if (statusWritten > 0) {
              await recordProvenance(dbChar.id, loreSource, "status");
            }
          }

          // Save Relationships
          // AI phases carry reveal chapters (including an "Unknown" phase for
          // secret relations); the timeless infobox is only a fallback.
          const relationsToSave =
            (parsed.relationships?.length ?? 0) > 0
              ? (parsed.relationships ?? [])
              : infoboxRelations.map((r) => ({ ...r, isSensitive: false }));
          if (relationsToSave.length > 0) {
            const written = await withRelLock(() => saveRelationships(dbChar.id, relationsToSave, introduced));
            if (written > 0) {
              const relSource: ProvenanceSource =
                (parsed.relationships?.length ?? 0) > 0 ? loreSource : "fandom";
              await recordProvenance(dbChar.id, relSource, "relationship");
            }
            if (written > 0 && infoboxRelations.length > 0) {
              addLog(`${dbChar.name}: ${written} relasi infobox (${infoboxRelations.map((r) => r.relationType).filter((t, i, a) => a.indexOf(t) === i).join(", ")}).`);
            }
          }

          addLog(`Lore karakter ${dbChar.name} berhasil diekstrak.`);
          await new Promise((r) => setTimeout(r, 2000)); // rate limit buffer
        } catch (err: unknown) {
          addLog(`Error lore sync ${dbChar.name}: ${err instanceof Error ? err.message : String(err)}`);
        }
      });

      globalState.completedSeries++;
      globalState.progress = Math.round((globalState.completedSeries / globalState.totalSeries) * 100);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      addLog(`Error lore sync ${media.title}: ${msg}`);
      globalState.lastError = msg;
    }
  }

  addLog("[Lore Sync] Ekstraksi lore selesai!");
  } finally {
    await lock.release();
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

function finishSync(runId: number) {
  // A stale run (cancelled, then replaced by a new one) must not touch state.
  if (runId !== control.activeRunId) return;
  const finishedAt = new Date().toISOString();
  const wasCancelled = control.cancelRequested;
  globalState.isRunning = false;
  globalState.cancelling = false;
  globalState.finishedAt = finishedAt;
  globalState.currentSeries = "";
  globalState.currentCharacter = "";
  if (!wasCancelled) globalState.progress = 100;
  if (globalState.syncMode === "catalog") {
    globalState.lastCatalogSync = finishedAt;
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

/**
 * Start Tier 1 catalog sync (NO AI, cached API calls only).
 * Safe to run automatically — zero token cost.
 */
export function startCatalogSync(targetAnilistId?: number): { started: boolean; message: string } {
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
    runCatalogSync(targetAnilistId, runId)
      .then(() => finishSync(runId))
      .catch((err) => {
        console.error("Catalog sync fatal error:", err);
        globalState.lastError = err.message;
        finishSync(runId);
      });
  });

  return { started: true, message: "Catalog sync dimulai (tanpa AI, cached)." };
}

/**
 * Start Tier 2 lore sync (AI-powered — CONSUMES TOKENS).
 * Only triggered manually via API. Not run by background daemon.
 */
export function startLoreSync(
  targetAnilistId?: number,
  opts?: { batch?: number },
): { started: boolean; message: string; batch?: number; reviewMode?: boolean } {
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

  setImmediate(() => {
    runLoreSync(targetAnilistId, opts?.batch, runId)
      .then(() => finishSync(runId))
      .catch((err) => {
        console.error("Lore sync fatal error:", err);
        globalState.lastError = err.message;
        finishSync(runId);
      });
  });

    return { started: true, message: "Lore sync dimulai (AI-powered, memakan token).", batch: opts?.batch, reviewMode: process.env.LORE_SYNC_REVIEW === "true" };
}

/** @deprecated Use startCatalogSync instead. Kept for backward compatibility. */
export function startBackgroundSync(targetAnilistId?: number): { started: boolean; message: string } {
  return startCatalogSync(targetAnilistId);
}

// ---------------------------------------------------------------------------
// Background Daemon — runs Tier 1 (catalog) automatically + Tier 2 (lore) optionally
// ---------------------------------------------------------------------------

let daemonStarted = false;

/**
 * Background daemon that auto-runs catalog sync on startup + periodic intervals.
 * Tier 1 (catalog sync) always runs — NO AI token consumption.
 * Tier 2 (lore sync) runs only if ENABLE_AUTO_LORE_SYNC="true" — CONSUMES AI TOKENS.
 */
export function initBackgroundDaemon(intervalHours = 6) {
  if (daemonStarted) return;
  daemonStarted = true;

  const autoLoreSync = process.env.ENABLE_AUTO_LORE_SYNC === "true";
  const loreIntervalHours = parseInt(process.env.LORE_SYNC_INTERVAL_HOURS || "168", 10);
  // Token-bounded automatic cycles: 0 = no batch limit (full run).
  const loreBatch = parseInt(process.env.LORE_SYNC_BATCH || "0", 10);
  const loreReview = process.env.LORE_SYNC_REVIEW === "true";

  addLog(
    `Background daemon aktif (catalog interval: ${intervalHours} jam). Tier 1 tanpa AI.` +
      (autoLoreSync
        ? ` Lore sync otomatis AKTIF setiap ${loreIntervalHours} jam` +
          ` (batch ${loreBatch > 0 ? `${loreBatch} seri` : "semua seri"},` +
          ` ${loreReview ? "masuk antrian review" : "langsung terbit"}; MEMAKAN TOKEN AI).`
        : " Lore sync manual (via admin panel)."),
  );

  // Defer initial catalog run by 8 seconds
  setTimeout(() => {
    if (!globalState.isRunning) {
      addLog("Menjalankan catalog sync otomatis awal...");
      startCatalogSync();
    }
  }, 8000);

  // Periodic catalog interval (Tier 1 — no AI)
  setInterval(() => {
    if (!globalState.isRunning) {
      addLog(`Menjalankan catalog sync otomatis berkala (${intervalHours} jam)...`);
      startCatalogSync();
    }
  }, intervalHours * 60 * 60 * 1000);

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
