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

import fs from "node:fs";
import path from "node:path";
import { prisma } from "../src/lib/prisma";
import { isBrokenImageUrl } from "../src/lib/auto-sync";
import {
  canonicalNameKey,
  duplicateKey,
  duplicateKeyTokens,
  isDuplicateAllowlisted,
} from "../src/lib/name-resolution";

const LEGACY_DUPLICATES = [
  { anilistId: 85364, title: "One Punch Man (Webcomic)", keepAnilistId: 74347, requireEmpty: false },
  { anilistId: 99026, title: "The Apothecary Diaries (Novel)", keepAnilistId: 99022, requireEmpty: false },
  { anilistId: 98361, title: "Three Days of Happiness (Novel)", keepAnilistId: 97553, requireEmpty: false },
  { anilistId: 85470, title: "Mushoku Tensei: Jobless Reincarnation (Novel)", keepAnilistId: 85564, requireEmpty: false },
  { anilistId: 136833, title: "Secrets of the Silent Witch (Novel)", keepAnilistId: 136834, requireEmpty: false },
  { anilistId: 145675, title: "From Old Country Bumpkin to Master Swordsman (curly-apostrophe duplicate)", keepAnilistId: 145614, requireEmpty: false },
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

// Keeper-name hygiene: surrounding quotes / trailing colon / zero-width are
// source artifacts, not identity. Clean names win keeper selection (losers'
// lore moves onto the keeper, so a clean husk beating a dirty lore row loses
// nothing); the keeper row is renamed to its cleaned form on apply.
const isCleanName = (s: string) =>
  s === s.trim() &&
  !/^<[^>]+>/.test(s) &&
  !/^["\u201C\u201D']|["\u201C\u201D']$/.test(s) &&
  !/:\s*$/.test(s) &&
  !/[/\\]/.test(s) &&
  !/[\u200B-\u200D\uFEFF]/.test(s) &&
  !/ {2,}/.test(s);
const cleanedName = (s: string) =>
  s.trim()
    .replace(/^["\u201C\u201D']+|["\u201C\u201D']+$/g, "")
    .replace(/^<big>(.*?)<\/big>$/i, "$1")
    .replace(/:\s*$/, "")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/ {2,}/g, " ")
    .trim();

// Integrity plan 4.1 + hardening A1: romanization duplicates share the
// detection key ("Lee Ho Jae" == "Ho-Jae Lee", "Uruma/Ran" == "Ran Uruma",
// quoted names, zero-width variants). See duplicateKey in name-resolution.
const tokenSetKey = duplicateKey;

type MergeChar = {
  id: string;
  name: string;
  aliases: string[];
  imageUrl: string;
  introducedAtChapter: number;
  lastAppearanceChapter: number | null;
  debutKnown: boolean;
  isProtagonist: boolean;
  _count: {
    descriptions: number;
    statuses: number;
    factionMemberships: number;
    sourceRelations: number;
    targetRelations: number;
  };
};

async function mergeDuplicateCharacters(apply: boolean) {
  console.log(`=== Character romanization merge (${apply ? "APPLY" : "DRY RUN"}) ===`);
  const all = (await prisma.character.findMany({
    select: {
      id: true, name: true, aliases: true, imageUrl: true,
      introducedAtChapter: true, lastAppearanceChapter: true,
      debutKnown: true, isProtagonist: true, mediaId: true,
      media: { select: { title: true } },
      _count: { select: { descriptions: true, statuses: true, factionMemberships: true, sourceRelations: true, targetRelations: true } },
    },
  })) as Array<MergeChar & { mediaId: string; media: { title: string } }>;

  const groups = new Map<string, typeof all>();
  for (const c of all) {
    const key = tokenSetKey(cleanedName(c.name));
    if (!key || isDuplicateAllowlisted(c.mediaId, key)) continue;
    const k = `${c.mediaId}\u0000${key}`;
    const a = groups.get(k) ?? [];
    a.push(c);
    groups.set(k, a);
  }
  // Manual canonical pairs (verified same person, same AniList image):
  // "Baeksan Ryu" vs "Baek-San Ryu" share canonicalNameKey but not token-set.
  const MANUAL_CANONICAL = new Set(["The Boxer\0baeksanryu"]);
  // Manual name pairs (verified same person, keys differ by spelling/paren):
  // - "Tae-Ha Beom" / "Beom Tae-ha (범태하)": paren Korean name.
  // - "Mayuri Hanyuu" / "Mayuri Hanyu": romanization spelling.
  // - "Kayden Break"/"Kayden", "Braham Eshwald"/"Braham",
  //   "Arie Hon Zahard"/"Arie Hon": husk rows with the short form.
  // - "Cale Henituse"/"Cale Henituse/Kim Rok Soo": slash-combined duplicate.
  // NOT paired: "Anak Zahard (Original)" — her texts are the ORIGINAL Anak
  // (mother of the current Anak Zahard, killed by the Royal Enforcement
  // Division): a different person, merging would corrupt both rows.
  const MANUAL_NAME_PAIRS: Array<{ title: string; a: string; b: string }> = [
    { title: "Tears on a Withered Flower", a: "Tae-Ha Beom", b: "Beom Tae-ha (\uBC94\uD0DC\uD558)" },
    { title: "2.5 Dimensional Seduction", a: "Mayuri Hanyuu", b: "Mayuri Hanyu" },
    { title: "Eleceed", a: "Kayden Break", b: "Kayden" },
    { title: "Overgeared", a: "Braham Eshwald", b: "Braham" },
    { title: "Tower of God", a: "Arie Hon Zahard", b: "Arie Hon" },
    { title: "Lout of Count\u2019s Family", a: "Cale Henituse", b: "Cale Henituse/Kim Rok Soo" },
    // Husk created by the still-running catalog sync after the first B3 apply:
    { title: "The Tutorial Is Too Tough!", a: "Ho-Jae Lee", b: "Lee Ho Jae" },
  ];
  // Pairs verified to form no token-set group (keys differ by spelling/paren),
  // so no group is ever merged twice.
  for (const p of MANUAL_NAME_PAIRS) {
    const members = all.filter((c) => c.media.title === p.title && (c.name === p.a || c.name === p.b));
    if (members.length < 2) {
      console.log(`- SKIP manual pair not found: "${p.a}" / "${p.b}" in "${p.title}"`);
      continue;
    }
    groups.set(`manualpair\0${p.title}\0${p.a}\0${p.b}`, members);
  }
  // Groups reviewed and judged NOT the same person (empty husks, no lore):
  // "Titan (Attack on Avengers)" vs "Attack Titan (Attack on Avengers)".
  const SKIP_GROUPS = new Set(["Attack on Titan: No Regrets\0attack avengers on titan"]);
  const canonGroups = new Map<string, typeof all>();
  for (const c of all) {
    const k = `${c.media.title}\0${canonicalNameKey(c.name)}`;
    const a = canonGroups.get(k) ?? [];
    a.push(c);
    canonGroups.set(k, a);
  }
  for (const [k, members] of canonGroups) {
    if (MANUAL_CANONICAL.has(k) && members.length > 1) {
      groups.set(`manual\0${k}`, members);
    }
  }

  const score = (c: MergeChar) =>
    c._count.descriptions * 3 + c._count.statuses * 2 +
    (c._count.sourceRelations + c._count.targetRelations) * 2 +
    c._count.factionMemberships + (c.imageUrl ? 1 : 0) + c.aliases.length * 0.1;

  let mergedGroups = 0;
  let mergedChars = 0;
  const samples: unknown[] = [];
  const deletedIds = new Set<string>();
  const backupDir = path.dirname("/tmp/opencode/merge-backup.json");
  if (apply) fs.mkdirSync(backupDir, { recursive: true });
  for (const [, groupMembers] of groups.entries()) {
    // A manual pair may also form a token-set group; never merge twice.
    const members = groupMembers.filter((m) => !deletedIds.has(m.id));
    if (members.length < 2) continue;
    const title = members[0].media.title;
    const tokens = duplicateKeyTokens(members[0].name);
    // Groups reviewed per-row and judged distinct people: never merge.
    if (SKIP_GROUPS.has(`${title}\0${duplicateKey(members[0].name)}`)) {
      console.log(`- SKIP reviewed-distinct: "${members[0].name}" x${members.length} in "${title}"`);
      continue;
    }
    // Single-token names may be different people (Requiem's Richard/Edward):
    // merge only when every row has the IDENTICAL name (verified same-person
    // husks: Phante/Beru/Hades), or the group came from MANUAL_CANONICAL.
    // Requiem never merges (plan 4.1/§7.4) — already proven different people.
    const identicalNames = new Set(members.map((m) => normName(m.name))).size === 1;
    if (title === "Requiem of the Rose King" || (tokens.length < 2 && !identicalNames)) {
      console.log(`- SKIP manual: "${members[0].name}" x${members.length} in "${title}" (tokens<2 or Requiem)`);
      continue;
    }
    const sorted = [...members].sort((a, b) => {
      const cleanDiff = Number(isCleanName(b.name)) - Number(isCleanName(a.name));
      return cleanDiff !== 0 ? cleanDiff : score(b) - score(a);
    });
    const keeper = sorted[0];
    const keeperName = cleanedName(keeper.name);
    const drops = sorted.slice(1);
    console.log(
      `[merge] "${title}": keep "${keeperName}" (score ${score(keeper).toFixed(1)}), ` +
        `drop ${drops.map((d) => `"${d.name}"`).join(", ")}`,
    );
    if (!apply) {
      for (const d of drops) deletedIds.add(d.id);
      continue;
    }

    const dropIds = drops.map((d) => d.id);
    const groupIds = members.map((m) => m.id);
    const backup = {
      keeper: keeper.id,
      chars: await prisma.character.findMany({ where: { id: { in: groupIds } } }),
      descriptions: await prisma.characterDescription.findMany({ where: { characterId: { in: groupIds } } }),
      statuses: await prisma.characterStatus.findMany({ where: { characterId: { in: groupIds } } }),
      memberships: await prisma.factionMembership.findMany({ where: { characterId: { in: groupIds } } }),
      relations: await prisma.relationship.findMany({
        where: { OR: [{ sourceCharacterId: { in: groupIds } }, { targetCharacterId: { in: groupIds } }] },
      }),
      provenance: await prisma.characterSourceProvenance.findMany({ where: { characterId: { in: groupIds } } }),
    };
    samples.push(backup);

    await prisma.$transaction(async (tx) => {
      // Relations: drop intra-group edges and exact pair+type+validFrom dupes
      // of keeper rows, remap the rest onto the keeper.
      const rels = await tx.relationship.findMany({
        where: { OR: [{ sourceCharacterId: { in: dropIds } }, { targetCharacterId: { in: dropIds } }] },
      });
      for (const r of rels) {
        const src = groupIds.includes(r.sourceCharacterId) ? keeper.id : r.sourceCharacterId;
        const tgt = groupIds.includes(r.targetCharacterId) ? keeper.id : r.targetCharacterId;
        if (src === tgt) {
          await tx.relationship.delete({ where: { id: r.id } });
          continue;
        }
        const dupe = await tx.relationship.findFirst({
          where: {
            relationType: r.relationType,
            validFrom: r.validFrom,
            OR: [
              { sourceCharacterId: src, targetCharacterId: tgt },
              { sourceCharacterId: tgt, targetCharacterId: src },
            ],
          },
        });
        if (dupe) {
          await tx.relationship.delete({ where: { id: r.id } });
        } else {
          await tx.relationship.update({
            where: { id: r.id },
            data: { sourceCharacterId: src, targetCharacterId: tgt },
          });
        }
      }
      // Memberships: drop collisions with keeper (same faction+validFrom).
      for (const m of await tx.factionMembership.findMany({ where: { characterId: { in: dropIds } } })) {
        const dupe = await tx.factionMembership.findFirst({
          where: { characterId: keeper.id, factionId: m.factionId, validFrom: m.validFrom },
        });
        if (dupe) await tx.factionMembership.delete({ where: { id: m.id } });
        else await tx.factionMembership.update({ where: { id: m.id }, data: { characterId: keeper.id } });
      }
      // Provenance: unique (characterId, source, field) — delete collisions.
      for (const p of await tx.characterSourceProvenance.findMany({ where: { characterId: { in: dropIds } } })) {
        const dupe = await tx.characterSourceProvenance.findFirst({
          where: { characterId: keeper.id, source: p.source, field: p.field },
        });
        if (dupe) await tx.characterSourceProvenance.delete({ where: { id: p.id } });
        else await tx.characterSourceProvenance.update({ where: { id: p.id }, data: { characterId: keeper.id } });
      }
      // Lore children move wholesale.
      await tx.characterDescription.updateMany({ where: { characterId: { in: dropIds } }, data: { characterId: keeper.id } });
      await tx.characterStatus.updateMany({ where: { characterId: { in: dropIds } }, data: { characterId: keeper.id } });
      // Keeper fields: union aliases (+drop names), fill image, known debut wins.
      const aliasSet = new Set(keeper.aliases.map((a) => a.toLowerCase()));
      for (const d of drops) {
        for (const a of [d.name, ...d.aliases]) {
          if (a.toLowerCase() !== keeperName.toLowerCase() && !aliasSet.has(a.toLowerCase())) {
            keeper.aliases.push(a);
            aliasSet.add(a.toLowerCase());
          }
        }
      }
      const knownDebut = members.find((m) => m.debutKnown);
      await tx.character.update({
        where: { id: keeper.id },
        data: {
          name: keeperName,
          aliases: keeper.aliases,
          imageUrl: keeper.imageUrl || drops.find((d) => d.imageUrl)?.imageUrl || "",
          isProtagonist: keeper.isProtagonist || members.some((m) => m.isProtagonist),
          ...(knownDebut
            ? { debutKnown: true, introducedAtChapter: knownDebut.introducedAtChapter }
            : { introducedAtChapter: Math.min(...members.map((m) => m.introducedAtChapter)) }),
          lastAppearanceChapter: members.reduce<number | null>(
            (acc, m) => (m.lastAppearanceChapter == null ? acc : acc == null ? m.lastAppearanceChapter : Math.max(acc, m.lastAppearanceChapter)),
            keeper.lastAppearanceChapter,
          ),
        },
      });
      await tx.character.deleteMany({ where: { id: { in: dropIds } } });
    });
    for (const d of drops) deletedIds.add(d.id);
    // Backup written per group so a crash mid-run keeps earlier groups.
    fs.writeFileSync("/tmp/opencode/merge-backup.json", JSON.stringify(samples, null, 2));
    mergedGroups++;
    mergedChars += drops.length;
  }

  if (apply) {
    fs.writeFileSync("/tmp/opencode/merge-backup.json", JSON.stringify(samples, null, 2));
    console.log(`✓ Merged ${mergedChars} chars in ${mergedGroups} groups; backup: /tmp/opencode/merge-backup.json`);
  } else {
    console.log("dry-run only — re-run with --apply (and --characters) to persist");
  }
}

async function main() {
  const apply = process.argv.includes("--apply");
  if (process.argv.includes("--characters")) {
    await mergeDuplicateCharacters(apply);
    return;
  }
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
