/**
 * One-off name hygiene (integrity plan 4.2): trim, collapse repeated spaces,
 * strip zero-width characters from Character.name/aliases; placeholder names
 * ("???") become "Unknown" (never deleted). Dry-run by default.
 *
 * Usage: npx tsx -r dotenv/config scripts/normalize-character-names.ts [--apply]
 */
import { prisma } from "../src/lib/prisma";

const clean = (s: string) =>
  s.replace(/[\u200B-\u200D\uFEFF\u2060]/g, "").replace(/\s+/g, " ").trim();

const isPlaceholder = (s: string) => !s.trim() || s.includes("???");

async function main() {
  const apply = process.argv.includes("--apply");
  console.log(`=== Normalize character names (${apply ? "APPLY" : "DRY RUN"}) ===`);
  const chars = await prisma.character.findMany({
    select: { id: true, name: true, aliases: true, mediaId: true },
  });

  // Per-media "Unknown" occupancy for placeholder renames.
  const unknownInMedia = new Map<string, number>();
  for (const c of chars) {
    if (c.name.trim().toLowerCase() === "unknown")
      unknownInMedia.set(c.mediaId, (unknownInMedia.get(c.mediaId) ?? 0) + 1);
  }

  let fixed = 0;
  for (const c of chars) {
    const aliases = c.aliases.map(clean).filter(Boolean);
    let name = clean(c.name);
    if (isPlaceholder(name)) {
      const alias = aliases.find((a) => !isPlaceholder(a));
      if (alias) {
        name = alias;
      } else {
        const n = (unknownInMedia.get(c.mediaId) ?? 0) + 1;
        unknownInMedia.set(c.mediaId, n);
        name = n === 1 ? "Unknown" : `Unknown (${n})`;
      }
    }
    const nameChanged = name !== c.name;
    const aliasesChanged = aliases.join("\n") !== c.aliases.join("\n");
    if (!nameChanged && !aliasesChanged) continue;
    fixed++;
    console.log(`  ${JSON.stringify(c.name)} -> ${JSON.stringify(name)}`);
    if (apply) {
      await prisma.character.update({
        where: { id: c.id },
        data: { name, ...(aliasesChanged ? { aliases: [...new Set(aliases)] } : {}) },
      });
    }
  }
  console.log(`done: ${fixed} characters ${apply ? "updated" : "would update"}`);
  await prisma.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
