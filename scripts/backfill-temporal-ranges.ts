/**
 * Backfill temporal ranges that exceed the series' catalog total (legacy data
 * written before write-time validation existed). Patterns mirror
 * scripts/backfill-debut.ts: dry-run by default, `--apply` to write.
 *
 * Repairs (idempotent, display-equivalent clamps):
 *  1. Character.introducedAtChapter > totalChapters        → clamp to total
 *  2. Character.lastAppearanceChapter < debut              → null (unverified)
 *  3. Character.lastAppearanceChapter > totalChapters      → clamp to total
 *  4. *.validFrom > totalChapters (desc/status/membership/relationship) → clamp
 *  5. Faction.introducedAtChapter > totalChapters          → clamp to total
 *  6. validUntil < validFrom (all temporal tables)         → validUntil = validFrom
 *     (such rows are currently invisible at every chapter; this makes them
 *      visible at exactly validFrom instead)
 *
 * Reported only, NOT mutated: exact-duplicate relationships (graph route
 * dedupes by unordered pair) and symmetric pairs (same). validUntil beyond
 * total is also left alone — it never affects what a chapter slider can show.
 *
 * Usage:
 *   npx tsx scripts/backfill-temporal-ranges.ts           # dry-run report
 *   npx tsx scripts/backfill-temporal-ranges.ts --apply   # write changes
 */

import { prisma } from "../src/lib/prisma";

const APPLY = process.argv.includes("--apply");

interface CountRow extends Record<string, unknown> {
  label: string;
  count: number;
}

async function counts(): Promise<CountRow[]> {
  return prisma.$queryRaw<CountRow[]>`
    select * from (
      select 'debutBeyondTotal' as label, count(*)::int as count from "Character" c join "Media" m on m.id = c."mediaId" where c."introducedAtChapter" > m."totalChapters"
      union all select 'lastAppearanceBeforeDebut', count(*)::int from "Character" c where c."lastAppearanceChapter" is not null and c."lastAppearanceChapter" < c."introducedAtChapter"
      union all select 'lastAppearanceBeyondTotal', count(*)::int from "Character" c join "Media" m on m.id = c."mediaId" where c."lastAppearanceChapter" > m."totalChapters"
      union all select 'descriptionsBeyondTotal', count(*)::int from "CharacterDescription" d join "Character" c on c.id = d."characterId" join "Media" m on m.id = c."mediaId" where d."validFrom" > m."totalChapters"
      union all select 'statusesBeyondTotal', count(*)::int from "CharacterStatus" s join "Character" c on c.id = s."characterId" join "Media" m on m.id = c."mediaId" where s."validFrom" > m."totalChapters"
      union all select 'membershipsBeyondTotal', count(*)::int from "FactionMembership" fm join "Character" c on c.id = fm."characterId" join "Media" m on m.id = c."mediaId" where fm."validFrom" > m."totalChapters"
      union all select 'factionsBeyondTotal', count(*)::int from "Faction" f join "Media" m on m.id = f."mediaId" where f."introducedAtChapter" > m."totalChapters"
      union all select 'relationshipsValidFromBeyondTotal', count(*)::int from "Relationship" r join "Media" m on m.id = r."mediaId" where r."validFrom" > m."totalChapters"
      union all select 'badRangeDescriptions', count(*)::int from "CharacterDescription" d where d."validUntil" is not null and d."validUntil" < d."validFrom"
      union all select 'badRangeStatuses', count(*)::int from "CharacterStatus" s where s."validUntil" is not null and s."validUntil" < s."validFrom"
      union all select 'badRangeMemberships', count(*)::int from "FactionMembership" fm where fm."validUntil" is not null and fm."validUntil" < fm."validFrom"
      union all select 'badRangeRelationships', count(*)::int from "Relationship" r where r."validUntil" is not null and r."validUntil" < r."validFrom"
      union all select 'exactDuplicateRelationships (report-only)', count(*)::int from (select 1 from "Relationship" group by "mediaId","sourceCharacterId","targetCharacterId","relationType","validFrom","validUntil" having count(*) > 1) t
      union all select 'symmetricRelationshipPairs (report-only)', count(*)::int from (select 1 from "Relationship" a join "Relationship" b on a."mediaId" = b."mediaId" and a."sourceCharacterId" = b."targetCharacterId" and a."targetCharacterId" = b."sourceCharacterId" and a.id < b.id) t
      union all select 'validUntilBeyondTotal (left as-is)', (select count(*)::int from "CharacterDescription" d join "Character" c on c.id = d."characterId" join "Media" m on m.id = c."mediaId" where d."validUntil" > m."totalChapters") + (select count(*)::int from "CharacterStatus" s join "Character" c on c.id = s."characterId" join "Media" m on m.id = c."mediaId" where s."validUntil" > m."totalChapters") + (select count(*)::int from "Relationship" r join "Media" m on m.id = r."mediaId" where r."validUntil" > m."totalChapters") + (select count(*)::int from "FactionMembership" fm join "Character" c on c.id = fm."characterId" join "Media" m on m.id = c."mediaId" where fm."validUntil" > m."totalChapters")
    ) s
  `;
}

async function apply() {
  type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];
  const steps: Array<[string, (tx: Tx) => Promise<unknown>]> = [
    ["lastAppearance < debut → null", (tx) => tx.$executeRaw`
      update "Character" set "lastAppearanceChapter" = null
      where "lastAppearanceChapter" is not null and "lastAppearanceChapter" < "introducedAtChapter"`],
    ["debut > total → clamp", (tx) => tx.$executeRaw`
      update "Character" c set "introducedAtChapter" = m."totalChapters"
      from "Media" m where c."mediaId" = m.id and c."introducedAtChapter" > m."totalChapters"`],
    ["lastAppearance > total → clamp", (tx) => tx.$executeRaw`
      update "Character" c set "lastAppearanceChapter" = m."totalChapters"
      from "Media" m where c."mediaId" = m.id and c."lastAppearanceChapter" > m."totalChapters"`],
    ["descriptions validFrom > total → clamp", (tx) => tx.$executeRaw`
      update "CharacterDescription" d set "validFrom" = m."totalChapters"
      from "Character" c, "Media" m where c.id = d."characterId" and c."mediaId" = m.id and d."validFrom" > m."totalChapters"`],
    ["statuses validFrom > total → clamp", (tx) => tx.$executeRaw`
      update "CharacterStatus" s set "validFrom" = m."totalChapters"
      from "Character" c, "Media" m where c.id = s."characterId" and c."mediaId" = m.id and s."validFrom" > m."totalChapters"`],
    ["memberships validFrom > total → clamp", (tx) => tx.$executeRaw`
      update "FactionMembership" fm set "validFrom" = m."totalChapters"
      from "Character" c, "Media" m where c.id = fm."characterId" and c."mediaId" = m.id and fm."validFrom" > m."totalChapters"`],
    ["factions introduced > total → clamp", (tx) => tx.$executeRaw`
      update "Faction" f set "introducedAtChapter" = m."totalChapters"
      from "Media" m where f."mediaId" = m.id and f."introducedAtChapter" > m."totalChapters"`],
    ["relationships validFrom > total → clamp", (tx) => tx.$executeRaw`
      update "Relationship" r set "validFrom" = m."totalChapters"
      from "Media" m where r."mediaId" = m.id and r."validFrom" > m."totalChapters"`],
    ["descriptions validUntil < validFrom → = validFrom", (tx) => tx.$executeRaw`
      update "CharacterDescription" set "validUntil" = "validFrom"
      where "validUntil" is not null and "validUntil" < "validFrom"`],
    ["statuses validUntil < validFrom → = validFrom", (tx) => tx.$executeRaw`
      update "CharacterStatus" set "validUntil" = "validFrom"
      where "validUntil" is not null and "validUntil" < "validFrom"`],
    ["memberships validUntil < validFrom → = validFrom", (tx) => tx.$executeRaw`
      update "FactionMembership" set "validUntil" = "validFrom"
      where "validUntil" is not null and "validUntil" < "validFrom"`],
    ["relationships validUntil < validFrom → = validFrom", (tx) => tx.$executeRaw`
      update "Relationship" set "validUntil" = "validFrom"
      where "validUntil" is not null and "validUntil" < "validFrom"`],
  ];

  await prisma.$transaction(async (tx) => {
    for (const [label, run] of steps) {
      const n = await run(tx);
      console.log(`  ${label}: ${n}`);
    }
  });
}

async function main() {
  console.log(`\nTemporal-range backfill — ${APPLY ? "APPLY" : "DRY-RUN (no writes; pass --apply)"}\n`);
  const before = await counts();
  for (const r of before) console.log(`  ${r.label}: ${r.count}`);

  if (APPLY) {
    console.log("\nApplying (single transaction):");
    await apply();
    console.log("\nAfter apply:");
    const after = await counts();
    for (const r of after) console.log(`  ${r.label}: ${r.count}`);
  } else {
    console.log("\nDry-run only. Re-run with --apply to write.");
  }
}

main()
  .catch((err) => { console.error(err); process.exit(1); })
  .finally(() => prisma.$disconnect());
