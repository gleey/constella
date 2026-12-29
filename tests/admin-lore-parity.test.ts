/**
 * Admin lore sync parity with scripts/enrich-all.ts CLI pipeline.
 * Run: npx tsx --test tests/admin-lore-parity.test.ts
 */
import assert from "node:assert/strict";
import {
  filterPendingLoreMedia,
  getLoreCallLimit,
  getLoreAttemptLimit,
  getLoreCharLimit,
} from "../src/lib/background-sync";

// Pending selection matches CLI --only-missing-lore: series with real lore are
// excluded, K4 attempted-empty series are skipped, the rest stay candidates.
const media = [
  { id: "m1", anilistId: 1 },
  { id: "m2", anilistId: 2 },
  { id: "m3", anilistId: 3 },
];
const pending = filterPendingLoreMedia(media, new Set(["m1"]), new Set([3]));
assert.deepEqual(pending, [{ id: "m2", anilistId: 2 }]);

// Budget defaults mirror the live batch chain flags (calls 500, attempts 600,
// char limit 40) and env overrides are validated.
const prevCall = process.env.LORE_SYNC_MAX_CALLS;
try {
  delete process.env.LORE_SYNC_MAX_CALLS;
  assert.equal(getLoreCallLimit(), 500);
  process.env.LORE_SYNC_MAX_CALLS = "123";
  assert.equal(getLoreCallLimit(), 123);
  process.env.LORE_SYNC_MAX_CALLS = "0";
  assert.equal(getLoreCallLimit(), 500);
  process.env.LORE_SYNC_MAX_CALLS = "abc";
  assert.equal(getLoreCallLimit(), 500);
} finally {
  if (prevCall === undefined) delete process.env.LORE_SYNC_MAX_CALLS;
  else process.env.LORE_SYNC_MAX_CALLS = prevCall;
}
assert.equal(getLoreAttemptLimit(""), 600);
assert.equal(getLoreCharLimit(""), 40);

console.log("admin-lore-parity tests passed");
