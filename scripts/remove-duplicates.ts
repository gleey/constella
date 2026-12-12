/**
 * Audit and clean up verified duplicate media entries and broken/placeholder
 * character image URLs.
 *
 * Defaults to dry-run; pass `--apply` to persist deletions/updates.
 *
 * Usage:
 *   npx tsx -r dotenv/config scripts/remove-duplicates.ts
 *   npx tsx -r dotenv/config scripts/remove-duplicates.ts --apply
 */

import { prisma } from "../src/lib/prisma";
import { isBrokenImageUrl } from "../src/lib/auto-sync";

const LEGACY_DUPLICATES = [
  { anilistId: 85364, title: "One Punch Man (Webcomic)", keepAnilistId: 74347, requireEmpty: false },
  { anilistId: 99026, title: "The Apothecary Diaries (Novel)", keepAnilistId: 99022, requireEmpty: false },
  { anilistId: 98361, title: "Three Days of Happiness (Novel)", keepAnilistId: 97553, requireEmpty: false },
  { anilistId: 85470, title: "Mushoku Tensei: Jobless Reincarnation (Novel)", keepAnilistId: 85564, requireEmpty: false },
  { anilistId: 136833, title: "Secrets of the Silent Witch (Novel)", keepAnilistId: 136834, requireEmpty: false },
  // Empty adaptation/one-shot duplicates where a populated sibling exists:
  { anilistId: 109302, title: "Adachi and Shimamura (empty duplicate)", keepAnilistId: 92550, requireEmpty: true },
  { anilistId: 96798, title: "Classroom of the Elite (empty duplicate)", keepAnilistId: 94970, requireEmpty: true },
  { anilistId: 106531, title: "My Happy Marriage (empty duplicate)", keepAnilistId: 125444, requireEmpty: true },
  { anilistId: 87225, title: "Tsukimichi: Moonlit Fantasy (empty duplicate)", keepAnilistId: 87224, requireEmpty: true },
  { anilistId: 103028, title: "Burn the Witch (empty one-shot)", keepAnilistId: 116827, requireEmpty: true },
  { anilistId: 48200, title: "Classmates (empty duplicate)", keepAnilistId: 39699, requireEmpty: true },
];

// Populated duplicates (plan 6.2): move non-overlapping characters (with their
// lore children) into the keeper, then delete the drop side. Overlapping
// characters stay with the keeper's own rows; drop-side copies are deleted.
// ponytail: no relationship remapping — verified 0 rels on all pairs at write
// time; add remap when a pair actually carries relationships.
const MERGE_PAIRS = [
  { dropAnilistId: 85976, keepAnilistId: 85934 },
  { dropAnilistId: 187169, keepAnilistId: 85286 },
  { dropAnilistId: 43290, keepAnilistId: 107790 },
  { dropAnilistId: 107235, keepAnilistId: 99218 },
  { dropAnilistId: 213988, keepAnilistId: 128663 },
  { dropAnilistId: 87225, keepAnilistId: 87224 },
];

const normName = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

async function main() {
  const apply = process.argv.includes("--apply");
  console.log(`=== Catalog Duplicate & Broken Image Cleanup (${apply ? "APPLY" : "DRY RUN"}) ===`);

  for (const item of LEGACY_DUPLICATES) {
    const existing = await prisma.media.findUnique({
      where: { anilistId: item.anilistId },
      select: {
        id: true,
        title: true,
        _count: { select: { characters: true, relationships: true } },
      },
    });

    if (!existing) continue;
    if (item.requireEmpty && (existing._count.characters > 0 || existing._count.relationships > 0)) {
      console.log(
        `- Skipping ${existing.title} (${item.anilistId}): has ${existing._count.characters} chars / ${existing._count.relationships} rels.`,
      );
      continue;
    }

    if (apply) {
      await prisma.media.delete({ where: { id: existing.id } });
      console.log(`✓ Deleted duplicate: "${existing.title}" (AniList: ${item.anilistId}, kept: ${item.keepAnilistId})`);
    } else {
      console.log(`[dry-run] Would delete duplicate: "${existing.title}" (AniList: ${item.anilistId}, kept: ${item.keepAnilistId})`);
    }
  }

  // Populated-pair merges (plan 6.2)
  for (const pair of MERGE_PAIRS) {
    const drop = await prisma.media.findUnique({
      where: { anilistId: pair.dropAnilistId },
      select: { id: true, title: true, _count: { select: { characters: true, relationships: true } } },
    });
    const keep = await prisma.media.findUnique({
      where: { anilistId: pair.keepAnilistId },
      select: { id: true, _count: { select: { characters: true } } },
    });
    if (!drop || !keep) continue;
    if (drop._count.relationships > 0) {
      console.log(`- Skipping merge ${pair.dropAnilistId}→${pair.keepAnilistId}: drop side has ${drop._count.relationships} relationships (remap not implemented).`);
      continue;
    }
    const keepNames = new Set(
      (await prisma.character.findMany({ where: { mediaId: keep.id }, select: { name: true } })).map((c) => normName(c.name)),
    );
    const dropChars = await prisma.character.findMany({
      where: { mediaId: drop.id },
      select: { id: true, name: true },
    });
    const toMove = dropChars.filter((c) => !keepNames.has(normName(c.name)));
    const toDrop = dropChars.filter((c) => keepNames.has(normName(c.name)));
    console.log(
      `[merge] ${drop.title} (${pair.dropAnilistId}→${pair.keepAnilistId}): move ${toMove.length}, drop-overlap ${toDrop.length}`,
    );
    if (apply) {
      for (const c of toMove) {
        await prisma.character.update({ where: { id: c.id }, data: { mediaId: keep.id } });
      }
      await prisma.media.delete({ where: { id: drop.id } });
      console.log(`✓ Merged ${pair.dropAnilistId} into ${pair.keepAnilistId}; deleted drop media.`);
    }
  }

  // Report remaining case-insensitive title collisions for manual inspection
  const dupGroups = await prisma.$queryRaw<Array<{ lower_title: string; cnt: number }>>`
    SELECT lower(title) as lower_title, count(*)::int as cnt
    FROM "Media"
    GROUP BY lower(title)
    HAVING count(*) > 1
  `;
  if (dupGroups.length > 0) {
    console.log(`\nTitle collision groups (${dupGroups.length}) — inspect manually (many are distinct works like Wind Breaker KR vs JP):`);
    for (const g of dupGroups) {
      const members = await prisma.media.findMany({
        where: { title: { equals: g.lower_title, mode: "insensitive" } },
        select: {
          anilistId: true,
          title: true,
          countryOfOrigin: true,
          totalChapters: true,
          _count: { select: { characters: true, relationships: true } },
        },
        orderBy: { anilistId: "asc" },
      });
      console.log(
        `  • ${g.lower_title}: ` +
          members
            .map((m) => `${m.anilistId} (${m.countryOfOrigin}, ${m.totalChapters}ch, ${m._count.characters}c/${m._count.relationships}r)`)
            .join(" | "),
      );
    }
  }

  // Find non-empty Character.imageUrl rows that fail isBrokenImageUrl (placeholders/defaults/local paths)
  const candidates = await prisma.character.findMany({
    where: { imageUrl: { not: "" } },
    select: { id: true, imageUrl: true },
  });
  const brokenIds = candidates.filter((c) => isBrokenImageUrl(c.imageUrl)).map((c) => c.id);
  console.log(`\nBroken/placeholder non-empty character imageUrls found: ${brokenIds.length}`);

  if (apply && brokenIds.length > 0) {
    const res = await prisma.character.updateMany({
      where: { id: { in: brokenIds } },
      data: { imageUrl: "" },
    });
    console.log(`✓ Cleared ${res.count} broken/placeholder character imageUrl values to "".`);
  }

  const remainingCount = await prisma.media.count();
  console.log(`\nDone. Total media in DB: ${remainingCount}`);
}

main()
  .catch((e) => {
    console.error("Error during cleanup:", e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
