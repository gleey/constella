/**
 * Followup A1: catalog purge must never run when every source returned an
 * empty cast — one transient AniList/Fandom failure would otherwise
 * cascade-delete the existing roster + lore.
 * Run: npx tsx -r dotenv/config tests/purge-guard.test.ts
 */
import assert from "node:assert";
import { shouldPurgeStaleCast } from "../src/lib/background-sync";

// Empty cast from all sources: keep existing rows (the regression).
assert.equal(shouldPurgeStaleCast(0, 12), false);
assert.equal(shouldPurgeStaleCast(0, 0), false);
// Normal re-sync: new cast backs some rows, stale leftovers purge.
assert.equal(shouldPurgeStaleCast(25, 3), true);
// Nothing stale: no-op either way.
assert.equal(shouldPurgeStaleCast(25, 0), false);

console.log("purge-guard tests passed");
