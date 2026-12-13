/**
 * Diff two lore-audit snapshots (followup D1): prints scalar metric deltas
 * plus gained/lost lore media from the `loreMediaIds` lists, so a media
 * losing lore between runs is visible by ID instead of hiding in aggregates.
 *
 * Usage: npx tsx scripts/diff-lore-snapshots.ts <before.json> <after.json>
 */
import fs from "node:fs";

type Snapshot = {
  generatedAt?: string;
  loreMediaIds?: string[];
  media?: Record<string, number>;
  characters?: Record<string, number>;
  duplicateNameGroups?: number;
  integrity?: Record<string, number>;
};

function flatten(s: Snapshot): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(s.media ?? {})) out[`media.${k}`] = v;
  for (const [k, v] of Object.entries(s.characters ?? {})) out[`characters.${k}`] = v;
  for (const [k, v] of Object.entries(s.integrity ?? {})) out[`integrity.${k}`] = v;
  if (typeof s.duplicateNameGroups === "number") out.duplicateNameGroups = s.duplicateNameGroups;
  return out;
}

function main() {
  const [beforePath, afterPath] = process.argv.slice(2);
  if (!beforePath || !afterPath) {
    console.error("usage: diff-lore-snapshots.ts <before.json> <after.json>");
    process.exit(2);
  }
  const before = JSON.parse(fs.readFileSync(beforePath, "utf8")) as Snapshot;
  const after = JSON.parse(fs.readFileSync(afterPath, "utf8")) as Snapshot;

  const b = flatten(before);
  const a = flatten(after);
  console.log(`before: ${before.generatedAt ?? "?"}  after: ${after.generatedAt ?? "?"}`);
  for (const k of [...new Set([...Object.keys(b), ...Object.keys(a)])].sort()) {
    if (b[k] !== a[k]) console.log(`${k}: ${b[k] ?? "?"} -> ${a[k] ?? "?"}`);
  }

  const beforeIds = new Set(before.loreMediaIds ?? []);
  const afterIds = new Set(after.loreMediaIds ?? []);
  const gained = [...afterIds].filter((id) => !beforeIds.has(id)).sort();
  const lost = [...beforeIds].filter((id) => !afterIds.has(id)).sort();
  console.log(`\nlore media: ${beforeIds.size} -> ${afterIds.size} (gained ${gained.length}, lost ${lost.length})`);
  if (gained.length) console.log(`gained: ${gained.join(", ")}`);
  if (lost.length) console.log(`lost: ${lost.join(", ")}`);

  // Integrity plan 3.2: a rise in misattributed descriptions fails the diff.
  const misBefore = before.integrity?.misattributedDescriptions;
  const misAfter = after.integrity?.misattributedDescriptions;
  if (typeof misBefore === "number" && typeof misAfter === "number" && misAfter > misBefore) {
    console.error(`\nFAIL: misattributedDescriptions rose ${misBefore} -> ${misAfter}`);
    process.exit(1);
  }
}

main();
