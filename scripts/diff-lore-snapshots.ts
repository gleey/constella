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
  dirtySnapshot?: boolean;
  dbCounts?: Record<string, number>;
  loreMediaIds?: string[];
  media?: Record<string, number>;
  characters?: Record<string, number>;
  duplicateNameGroups?: number;
  integrity?: Record<string, number>;
  detail?: Record<string, unknown>;
};

function flatten(s: Snapshot): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(s.media ?? {})) out[`media.${k}`] = v;
  for (const [k, v] of Object.entries(s.characters ?? {})) out[`characters.${k}`] = v;
  for (const [k, v] of Object.entries(s.integrity ?? {})) out[`integrity.${k}`] = v;
  // P3.2: numeric detail detectors participate in the diff gate too.
  for (const [k, v] of Object.entries(s.detail ?? {})) {
    if (typeof v === "number") out[`detail.${k}`] = v;
  }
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

  // Hardening A3/A4 gates: dirty snapshots are never comparable; a rise in
  // new/legacy misattributions, duplicate token-set groups, or placeholders
  // fails the diff. Old snapshots without the split fall back to the total.
  const failures: string[] = [];
  if (before.dirtySnapshot || after.dirtySnapshot) {
    failures.push(`dirty snapshot (before=${before.dirtySnapshot ?? false}, after=${after.dirtySnapshot ?? false})`);
  }
  const gate = (label: string, b?: number, a?: number) => {
    if (typeof b === "number" && typeof a === "number" && a > b) failures.push(`${label} rose ${b} -> ${a}`);
  };
  gate("integrity.misattributedNew", before.integrity?.misattributedNew, after.integrity?.misattributedNew);
  gate("integrity.misattributedLegacy", before.integrity?.misattributedLegacy, after.integrity?.misattributedLegacy);
  if (before.integrity?.misattributedNew === undefined && after.integrity?.misattributedNew === undefined) {
    gate("integrity.misattributedDescriptions", before.integrity?.misattributedDescriptions, after.integrity?.misattributedDescriptions);
  }
  gate("integrity.duplicateTokenSetGroups", before.integrity?.duplicateTokenSetGroups, after.integrity?.duplicateTokenSetGroups);
  gate("integrity.placeholderNames", before.integrity?.placeholderNames, after.integrity?.placeholderNames);
  if (before.dbCounts && after.dbCounts && before.dbCounts.media !== after.dbCounts.media) {
    console.log(`note: dbCounts.media differs (${before.dbCounts.media} -> ${after.dbCounts.media}); bases differ, compare with care`);
  }
  if (failures.length) {
    console.error(`\nFAIL: ${failures.join("; ")}`);
    process.exit(1);
  }
}

main();
