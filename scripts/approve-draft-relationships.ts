/**
 * Auto-approve relationships parked in lore drafts. Relationships now go
 * straight to the live graph (see background-sync lore review branch and
 * /api/admin/ingest); this one-off drains the existing queue the same way:
 * write each draft's relationships (deduped per unordered pair + type, like
 * saveRelationships), then strip them from parsedJson so a later manual
 * approve cannot double-write. Relationship-only drafts (no descriptions,
 * statuses, or factions left) are closed as REJECTED — consumed, not lost.
 *
 * Usage:
 *   npx tsx scripts/approve-draft-relationships.ts           # dry-run report
 *   npx tsx scripts/approve-draft-relationships.ts --apply    # write changes
 */

import { prisma } from "../src/lib/prisma";
import { resolveCharacterName } from "../src/lib/name-resolution";
import { validateTemporalBounds } from "../src/lib/temporal";
import type { GeminiParsedCharacter } from "../src/lib/gemini";

const APPLY = process.argv.includes("--apply");

async function main() {
  const drafts = await prisma.draftIngestion.findMany({
    where: { status: { in: ["PENDING", "UNRESOLVED"] } },
    orderBy: { createdAt: "asc" },
  });

  let relsWritten = 0;
  let draftsStripped = 0;
  let draftsClosed = 0;
  let skipped = 0;

  for (const draft of drafts) {
    const parsed = draft.parsedJson as unknown as GeminiParsedCharacter;
    const rels = parsed.relationships ?? [];
    if (rels.length === 0) {
      skipped++;
      continue;
    }

    const media = await prisma.media.findUnique({
      where: { id: draft.mediaId },
      select: { totalChapters: true },
    });
    const characters = await prisma.character.findMany({
      where: { mediaId: draft.mediaId },
      select: { id: true, name: true, aliases: true, introducedAtChapter: true },
    });
    const source = characters.find((c) => c.name === draft.characterName);
    if (!media || !source) {
      skipped++;
      continue;
    }

    for (const r of rels) {
      const targetId = resolveCharacterName(r.targetName, characters);
      if (!targetId || targetId === source.id || !r.relationType) continue;
      const target = characters.find((c) => c.id === targetId);
      const vFrom = Math.min(
        media.totalChapters,
        Math.max(1, r.validFrom || source.introducedAtChapter, source.introducedAtChapter, target?.introducedAtChapter ?? 1),
      );
      const vUntil =
        r.validUntil !== null && r.validUntil !== undefined && r.validUntil > vFrom ? r.validUntil : null;
      try {
        validateTemporalBounds(vFrom, vUntil);
      } catch {
        continue;
      }
      if (APPLY) {
        await prisma.relationship.deleteMany({
          where: {
            mediaId: draft.mediaId,
            relationType: r.relationType,
            OR: [
              { sourceCharacterId: source.id, targetCharacterId: targetId },
              { sourceCharacterId: targetId, targetCharacterId: source.id },
            ],
          },
        });
        await prisma.relationship.create({
          data: {
            mediaId: draft.mediaId,
            sourceCharacterId: source.id,
            targetCharacterId: targetId,
            relationType: r.relationType,
            validFrom: vFrom,
            validUntil: vUntil,
            isSensitive: Boolean(r.isSensitive),
          },
        });
      }
      relsWritten++;
    }

    const hasOtherLore =
      (parsed.descriptions?.length ?? 0) > 0 ||
      (parsed.statuses?.length ?? 0) > 0 ||
      (parsed.factions?.length ?? 0) > 0;

    if (APPLY) {
      await prisma.draftIngestion.update({
        where: { id: draft.id },
        data: {
          parsedJson: { ...parsed, relationships: [] } as object,
          ...(hasOtherLore ? {} : { status: "REJECTED", reviewedAt: new Date() }),
        },
      });
    }
    draftsStripped++;
    if (!hasOtherLore) draftsClosed++;
  }

  console.log(
    `${APPLY ? "[APPLY]" : "[DRY-RUN]"} drafts=${drafts.length} relsWritten=${relsWritten} draftsStripped=${draftsStripped} draftsClosed(rel-only)=${draftsClosed} skipped(no-rels/source)=${skipped}`,
  );
  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
