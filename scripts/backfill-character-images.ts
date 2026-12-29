/**
 * Backfill missing character portraits from AniList (full paginated cast),
 * Fandom Wiki (category images + per-page infobox/pageimages), the secondary
 * alt roster (Kitsu/Wikipedia/MAL/Tenrai/jikan-edge names) and per-character Shikimori
 * exact-name lookups.
 *
 * Safe by default: dry-run unless --apply is passed. Only updates the
 * imageUrl of characters whose current image is missing/broken; never touches
 * covers, rosters, lore or chapter data.
 *
 * Usage:
 *   npx tsx -r dotenv/config scripts/backfill-character-images.ts [options]
 *     --apply              write imageUrl + provenance to DB (default dry-run)
 *     --limit N            max media series, sorted by missing count (default 25, 0 = all)
 *     --media VALUE        title substring, anilistId or media UUID
 *     --char-limit N       max missing characters per media (default 0 = all)
 *     --concurrency N      parallel Fandom page lookups per media (default 3, max 8)
 *     --shikimori-limit N  max Shikimori lookups per media (default 30, 0 = off)
 */

import { prisma } from "../src/lib/prisma";
import { fetchAllMediaCharacters } from "../src/lib/anilist";
import {
  fetchCharacterImage,
  fetchFandomCategoryCharactersPaginated,
  resolveFandomWikiSubdomain,
  wikiHostToTarget,
  type FandomCharacterSummary,
} from "../src/lib/fandom";
import {
  fetchAltCharacterRoster,
  fetchShikimoriCharacterImage,
} from "../src/lib/alt-sources";
import { isBrokenImageUrl } from "../src/lib/auto-sync";
import { matchCharacterImages } from "../src/lib/image-backfill";
import { recordProvenance, type ProvenanceSource } from "../src/lib/provenance";
import { acquireSyncLock, isSyncLockHeld, SYNC_LOCKS } from "../src/lib/sync-lock";
import { resetFetchPool } from "../src/lib/fetch-pool";

interface BackfillOptions {
  apply: boolean;
  limit: number;
  media: string | null;
  charLimit: number;
  concurrency: number;
  shikimoriLimit: number;
}

interface Assignment {
  imageUrl: string;
  source: ProvenanceSource;
}

interface SeriesStats {
  anilist: number;
  fandomCategory: number;
  fandomPage: number;
  alt: number;
  shikimori: number;
}

function getArg(args: string[], name: string): string | undefined {
  const eq = args.find((arg) => arg.startsWith(`--${name}=`));
  if (eq) return eq.slice(name.length + 3);
  const idx = args.indexOf(`--${name}`);
  return idx >= 0 ? args[idx + 1] : undefined;
}

function parseOptions(): BackfillOptions {
  const args = process.argv.slice(2);
  const limitRaw = Number(getArg(args, "limit") ?? 25);
  const charLimitRaw = Number(getArg(args, "char-limit") ?? 0);
  const concurrencyRaw = Number(getArg(args, "concurrency") ?? 3);
  const shikimoriLimitRaw = Number(getArg(args, "shikimori-limit") ?? 30);
  return {
    apply: args.includes("--apply"),
    limit: Number.isFinite(limitRaw) && limitRaw >= 0 ? Math.floor(limitRaw) : 25,
    media: getArg(args, "media")?.trim() || null,
    charLimit: Number.isFinite(charLimitRaw) && charLimitRaw > 0 ? Math.floor(charLimitRaw) : 0,
    concurrency: Number.isFinite(concurrencyRaw)
      ? Math.min(8, Math.max(1, Math.floor(concurrencyRaw)))
      : 3,
    shikimoriLimit:
      Number.isFinite(shikimoriLimitRaw) && shikimoriLimitRaw >= 0
        ? Math.floor(shikimoriLimitRaw)
        : 30,
  };
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workerCount = Math.min(concurrency, items.length);
  const workers = Array.from({ length: workerCount }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await fn(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

let lockRelease: (() => Promise<void>) | null = null;

function remainingCharacters(
  characters: Array<{ id: string; name: string; aliases: string[] }>,
  assigned: Map<string, Assignment>,
) {
  return characters.filter((character) => !assigned.has(character.id));
}

async function main() {
  const options = parseOptions();
  console.log(
    `=== Character image backfill (${options.apply ? "APPLY" : "DRY RUN"}) ===`,
  );

  if (await isSyncLockHeld(SYNC_LOCKS.LORE)) {
    console.error(
      "[LOCK] Lore enrichment/batch sedang berjalan (advisory lock dipegang). Ulangi setelah selesai.",
    );
    process.exitCode = 3;
    return;
  }

  const catalogLock = await acquireSyncLock(SYNC_LOCKS.CATALOG);
  if (!catalogLock.acquired) {
    console.error(
      "[LOCK] Catalog sync sedang berjalan (advisory lock dipegang). Ulangi setelah selesai.",
    );
    process.exitCode = 2;
    return;
  }
  lockRelease = catalogLock.release;

  const allMedia = await prisma.media.findMany({
    select: {
      id: true,
      title: true,
      anilistId: true,
      type: true,
      wikiHost: true,
      characters: {
        select: { id: true, name: true, aliases: true, imageUrl: true },
      },
    },
  });

  const mediaWithMissing = allMedia
    .map((media) => {
      const missing = media.characters.filter((character) =>
        isBrokenImageUrl(character.imageUrl),
      );
      return { media, missingCount: missing.length };
    })
    .filter((entry) => entry.missingCount > 0)
    .sort(
      (a, b) =>
        b.missingCount - a.missingCount ||
        a.media.title.localeCompare(b.media.title),
    );

  let selected = mediaWithMissing;
  if (options.media) {
    const needle = options.media.toLowerCase();
    selected = selected.filter(
      ({ media }) =>
        media.title.toLowerCase().includes(needle) ||
        String(media.anilistId) === options.media ||
        media.id === options.media,
    );
  }
  if (options.limit > 0) selected = selected.slice(0, options.limit);

  const totalMissingAll = mediaWithMissing.reduce(
    (sum, entry) => sum + entry.missingCount,
    0,
  );
  const totalMissingSelected = selected.reduce(
    (sum, entry) => sum + entry.missingCount,
    0,
  );
  console.log(
    `DB: ${allMedia.length} media, ${mediaWithMissing.length} media dengan foto kosong/rusak, ${totalMissingAll} karakter tanpa foto.`,
  );
  console.log(
    `Dipilih: ${selected.length} media, ${totalMissingSelected} karakter. concurrency=${options.concurrency}${options.charLimit > 0 ? ` char-limit=${options.charLimit}` : ""}`,
  );
  if (selected.length === 0) {
    console.log("Tidak ada media yang cocok. Selesai.");
    return;
  }

  const totals: SeriesStats = {
    anilist: 0,
    fandomCategory: 0,
    fandomPage: 0,
    alt: 0,
    shikimori: 0,
  };
  let attemptedCharacters = 0;
  let resolvedCharacters = 0;
  let failedSeries = 0;

  for (let index = 0; index < selected.length; index++) {
    const { media, missingCount } = selected[index];
    const allMissing = media.characters.filter((character) =>
      isBrokenImageUrl(character.imageUrl),
    );
    const missing = options.charLimit > 0 ? allMissing.slice(0, options.charLimit) : allMissing;
    attemptedCharacters += missing.length;
    const assignments = new Map<string, Assignment>();
    const stats: SeriesStats = {
      anilist: 0,
      fandomCategory: 0,
      fandomPage: 0,
      alt: 0,
      shikimori: 0,
    };
    const assign = (characterId: string, imageUrl: string, source: ProvenanceSource) => {
      if (assignments.has(characterId)) return;
      assignments.set(characterId, { imageUrl, source });
    };

    console.log(
      `\n[${index + 1}/${selected.length}] ${media.title} (AniList ${media.anilistId}) — missing ${missing.length}/${media.characters.length} (total missing ${missingCount})`,
    );

    let titleForms = [media.title];

    // Tier 1: full paginated AniList cast (fetchMediaDetail only reads page 1).
    try {
      const anilist = await fetchAllMediaCharacters(media.anilistId);
      if (anilist.titleForms.length > 0) {
        titleForms = [...new Set([media.title, ...anilist.titleForms])];
      }
      if (anilist.truncated) {
        console.warn(
          `  [AniList] roster melebihi batas halaman (${anilist.pagesFetched} halaman).`,
        );
      }
      const roster = anilist.characters.filter(
        (character) => !isBrokenImageUrl(character.imageUrl),
      );
      const matches = matchCharacterImages(remainingCharacters(missing, assignments), roster);
      for (const match of matches) {
        assign(match.characterId, match.imageUrl, "anilist");
        stats.anilist++;
      }
    } catch (err) {
      console.warn(
        `  [AniList] gagal: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    // Tier 2: Fandom Wiki (resolve when the media has no persisted wikiHost).
    let wikiTarget = wikiHostToTarget(media.wikiHost);
    if (!wikiTarget && remainingCharacters(missing, assignments).length > 0) {
      try {
        wikiTarget = (await resolveFandomWikiSubdomain(
          media.title,
          titleForms,
          media.characters.length,
        )) ?? "";
        if (wikiTarget) console.log(`  [Fandom] wiki=${wikiTarget}`);
      } catch (err) {
        console.warn(
          `  [Fandom] resolve wiki gagal: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    } else if (wikiTarget) {
      console.log(`  [Fandom] wiki=${wikiTarget}`);
    }

    if (wikiTarget && remainingCharacters(missing, assignments).length > 0) {
      // Tier 2a: category roster images in one paginated pass.
      try {
        const category: FandomCharacterSummary[] =
          await fetchFandomCategoryCharactersPaginated(
            wikiTarget,
            Math.max(500, media.characters.length + 50),
          );
        const matches = matchCharacterImages(
          remainingCharacters(missing, assignments),
          category.map((entry) => ({ name: entry.name, imageUrl: entry.imageUrl })),
        );
        for (const match of matches) {
          assign(match.characterId, match.imageUrl, "fandom");
          stats.fandomCategory++;
        }
      } catch (err) {
        console.warn(
          `  [Fandom] category gagal: ${err instanceof Error ? err.message : String(err)}`,
        );
      }

      // Tier 2b: per-character pageimages / infobox / gallery lookup.
      const stillMissing = remainingCharacters(missing, assignments);
      if (stillMissing.length > 0) {
        const images = await mapWithConcurrency(
          stillMissing,
          options.concurrency,
          async (character) => {
            try {
              const image = await fetchCharacterImage(
                wikiTarget as string,
                character.name,
                character.aliases,
              );
              return image && !isBrokenImageUrl(image) ? image : null;
            } catch {
              return null;
            }
          },
        );
        images.forEach((image, i) => {
          if (!image) return;
          assign(stillMissing[i].id, image, "fandom");
          stats.fandomPage++;
        });
      }
    }

    // Tier 3: secondary roster (Kitsu / Wikipedia / MAL / Tenrai / jikan-edge).
    const stillMissing = remainingCharacters(missing, assignments);
    if (stillMissing.length > 0) {
      try {
        const altRoster = await fetchAltCharacterRoster(
          media.title,
          titleForms,
          media.type === "MANHWA" ? "MANHWA" : "MANGA",
          300,
          {
            mediaCharCount: media.characters.length,
            sources: ["mal", "tenrai", "jikan-edge"],
          },
        );
        const withImage = altRoster.filter(
          (entry) => entry.imageUrl && !isBrokenImageUrl(entry.imageUrl),
        );
        const matches = matchCharacterImages(
          stillMissing,
          withImage.map((entry) => ({
            name: entry.name,
            aliases: entry.aliases,
            imageUrl: entry.imageUrl,
          })),
        );
        for (const match of matches) {
          const source = withImage[match.candidateIndex]?.source ?? "kitsu";
          assign(match.characterId, match.imageUrl, source);
          stats.alt++;
        }
      } catch (err) {
        console.warn(
          `  [AltRoster] gagal: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    // Tier 4: Shikimori exact-name portrait lookup, bounded per media and
    // series-relation checked inside the helper.
    const shikimoriMissing = remainingCharacters(missing, assignments);
    if (shikimoriMissing.length > 0 && options.shikimoriLimit > 0) {
      const lookedUp = shikimoriMissing.slice(0, options.shikimoriLimit);
      for (const character of lookedUp) {
        try {
          const hit = await fetchShikimoriCharacterImage(
            character.name,
            character.aliases,
            titleForms,
          );
          if (hit && !isBrokenImageUrl(hit.imageUrl)) {
            assign(character.id, hit.imageUrl, "shikimori");
            stats.shikimori++;
          }
        } catch {
          // Skip this character; keep processing the rest.
        }
      }
    }

    const resolved = Array.from(assignments.entries());
    resolvedCharacters += resolved.length;
    totals.anilist += stats.anilist;
    totals.fandomCategory += stats.fandomCategory;
    totals.fandomPage += stats.fandomPage;
    totals.alt += stats.alt;
    totals.shikimori += stats.shikimori;

    const byId = new Map(missing.map((character) => [character.id, character]));
    for (const [characterId, assignment] of resolved) {
      const character = byId.get(characterId);
      console.log(
        `    + ${character?.name ?? characterId} [${assignment.source}] ${assignment.imageUrl.slice(0, 110)}`,
      );
      if (!options.apply) continue;
      try {
        await prisma.character.update({
          where: { id: characterId },
          data: { imageUrl: assignment.imageUrl },
        });
        await recordProvenance(characterId, assignment.source, "image");
      } catch (err) {
        failedSeries++;
        console.warn(
          `    ! DB update gagal untuk ${character?.name ?? characterId}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    console.log(
      `  → resolved ${resolved.length}/${missing.length}: anilist=${stats.anilist} fandomCategory=${stats.fandomCategory} fandomPage=${stats.fandomPage} alt=${stats.alt} shikimori=${stats.shikimori}${options.apply ? " (applied)" : " (dry-run)"}`,
    );

    // Bound undici's per-origin client pool on the small production VM.
    if ((index + 1) % 5 === 0) resetFetchPool();
  }

  const unresolved = attemptedCharacters - resolvedCharacters;
  console.log("\n=== Ringkasan backfill foto karakter ===");
  console.log(
    `Media diproses: ${selected.length}, karakter diperiksa: ${attemptedCharacters}, dapat foto: ${resolvedCharacters}, masih kosong: ${unresolved}`,
  );
  console.log(
    `Sumber: anilist=${totals.anilist}, fandomCategory=${totals.fandomCategory}, fandomPage=${totals.fandomPage}, alt=${totals.alt}, shikimori=${totals.shikimori}`,
  );
  if (failedSeries > 0) console.log(`DB update gagal: ${failedSeries}`);
  if (!options.apply) {
    console.log("Mode DRY RUN — tidak ada perubahan DB. Jalankan ulang dengan --apply.");
  }
}

main()
  .catch((err) => {
    console.error("Backfill gagal:", err);
    process.exit(1);
  })
  .finally(async () => {
    if (lockRelease) await lockRelease();
    await prisma.$disconnect();
  });
