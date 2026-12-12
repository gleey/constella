/**
 * Backfill `legacy` provenance for pre-provenance lore rows (plan 1.6).
 *
 * Characters that already have descriptions but no `description` provenance
 * row get one `legacy` row — honest "origin unknown" instead of a fabricated
 * `fandom` label. `legacy` is not chapter-capable, so debut/lastAppearance
 * are never tagged legacy (guardrail rejects them by design).
 *
 * Idempotent. Dry-run by default; pass --apply to write.
 *
 * Usage:
 *   npx tsx -r dotenv/config scripts/backfill-legacy-provenance.ts [--apply]
 */

import { prisma } from "../src/lib/prisma";
import { recordProvenance } from "../src/lib/provenance";

async function main() {
  const apply = process.argv.includes("--apply");

  const rows = await prisma.character.findMany({
    where: {
      descriptions: { some: {} },
      sourceProvenance: { none: { field: "description" } },
    },
    select: { id: true, name: true },
  });
  console.log(`[legacy] characters with description but no description provenance: ${rows.length}`);

  if (!apply) {
    console.log("[legacy] dry-run — pass --apply to write.");
    return;
  }

  let written = 0;
  for (const c of rows) {
    await recordProvenance(c.id, "legacy", "description", { confidence: "roster-only" });
    written++;
  }
  console.log(`[legacy] wrote ${written} legacy provenance rows.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
