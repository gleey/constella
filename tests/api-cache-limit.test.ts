/**
 * Regression: unbounded api-cache Map grew during multi-hour catalog syncs
 * until next-server hit V8 heap OOM. cacheSet must keep the map bounded,
 * evicting expired/oldest entries while retaining recent ones.
 * Run: npx tsx tests/api-cache-limit.test.ts
 */
import assert from "node:assert";
import { cacheClear, cacheGet, cacheSet, cacheStats } from "../src/lib/api-cache";

cacheClear();
for (let i = 0; i < 1200; i++) {
  cacheSet(`k${i}`, i);
}
assert.equal(cacheStats().size, 1000);
assert.equal(cacheGet("k0"), null);
assert.equal(cacheGet("k199"), null);
assert.equal(cacheGet("k200"), 200);
assert.equal(cacheGet("k1199"), 1199);
cacheClear();
console.log("api-cache-limit tests passed");
