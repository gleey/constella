/**
 * Provenance guardrails (plan 1.7/8.2): non-chapter-capable sources must
 * never write debut/lastAppearance; valid writes land; repeats upsert
 * without duplicating. Run: npx tsx -r dotenv/config tests/provenance-paths.test.ts
 */
import assert from "node:assert";
import { prisma } from "../src/lib/prisma";
import { recordProvenance } from "../src/lib/provenance";

async function main() {
  const media = await prisma.media.findFirst({ select: { id: true } });
  assert.ok(media, "need at least one media row");
  const probe = await prisma.character.create({
    data: { mediaId: media.id, name: "__provenance_probe__", aliases: [], imageUrl: "", introducedAtChapter: 1 },
  });

  try {
    // Guardrail: anilist roster-only source cannot claim a debut chapter.
    await recordProvenance(probe.id, "anilist", "debut");
    const debutRow = await prisma.characterSourceProvenance.findFirst({
      where: { characterId: probe.id, field: "debut" },
    });
    assert.equal(debutRow, null, "anilist debut provenance must be rejected");

    // Guardrail: legacy cannot claim lastAppearance either.
    await recordProvenance(probe.id, "legacy", "lastAppearance");
    const lastRow = await prisma.characterSourceProvenance.findFirst({
      where: { characterId: probe.id, field: "lastAppearance" },
    });
    assert.equal(lastRow, null, "legacy lastAppearance provenance must be rejected");

    // Valid write + idempotent upsert (no duplicates on repeat).
    await recordProvenance(probe.id, "legacy", "description", { confidence: "roster-only" });
    await recordProvenance(probe.id, "legacy", "description", { confidence: "roster-only" });
    const descRows = await prisma.characterSourceProvenance.findMany({
      where: { characterId: probe.id, field: "description" },
    });
    assert.equal(descRows.length, 1, "repeat recordProvenance must upsert, not duplicate");
    assert.equal(descRows[0].source, "legacy");
  } finally {
    await prisma.characterSourceProvenance.deleteMany({ where: { characterId: probe.id } });
    await prisma.character.delete({ where: { id: probe.id } });
  }

  console.log("provenance-paths tests passed");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
