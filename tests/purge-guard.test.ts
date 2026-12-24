/**
 * Followup A1: catalog purge must never run when every source returned an
 * empty cast — one transient AniList/Fandom failure would otherwise
 * cascade-delete the existing roster + lore.
 * Run: npx tsx -r dotenv/config tests/purge-guard.test.ts
 */
import assert from "node:assert";
import { shouldPurgeStaleCast, splitStaleByLore } from "../src/lib/background-sync";

// Empty cast from all sources: keep existing rows (the regression).
assert.equal(shouldPurgeStaleCast(0, 12), false);
assert.equal(shouldPurgeStaleCast(0, 0), false);
// Normal re-sync: new cast backs some rows, stale leftovers purge.
assert.equal(shouldPurgeStaleCast(25, 3), true);
// Fandom 429/5xx with a healthy AniList cast: partial roster must not purge.
assert.equal(shouldPurgeStaleCast(25, 466, true), false);
assert.equal(shouldPurgeStaleCast(0, 466, true), false);
// Nothing stale: no-op either way.
assert.equal(shouldPurgeStaleCast(25, 0), false);

// Hardening C1: lore-bearing stale rows are kept, lore-free rows purge.
const stale = [
  { id: "a", name: "Loreful" },
  { id: "b", name: "Husk" },
  { id: "c", name: "Also Husk" },
];
const split = splitStaleByLore(stale, new Set(["a"]));
assert.deepEqual(split.keep.map((c) => c.id), ["a"]);
assert.deepEqual(split.purge.map((c) => c.id), ["b", "c"]);
// All lore-bearing: nothing purges. None: everything purges.
assert.equal(splitStaleByLore(stale, new Set(["a", "b", "c"])).purge.length, 0);
assert.equal(splitStaleByLore(stale, new Set()).keep.length, 0);

console.log("purge-guard tests passed");
