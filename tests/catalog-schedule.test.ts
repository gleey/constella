/**
 * Regression check for catalog sync scheduling: restarts and long sweeps must
 * wait out the remaining interval after the last completed full run instead of
 * immediately re-running 8s after boot or mid-cycle via fixed setInterval.
 * Run: npx tsx -r dotenv/config tests/catalog-schedule.test.ts
 */
import assert from "node:assert";
import {
  CATALOG_BOOT_DELAY_MS,
  computeNextCatalogDelayMs,
} from "../src/lib/background-sync";

const HOUR = 60 * 60 * 1000;
const now = 1_700_000_000_000;

// Never completed before: use boot delay (or 0 when called from timer tick).
assert.equal(
  computeNextCatalogDelayMs({ intervalHours: 24, lastCompletedAtMs: null, nowMs: now }),
  CATALOG_BOOT_DELAY_MS,
);
assert.equal(
  computeNextCatalogDelayMs({ intervalHours: 24, lastCompletedAtMs: null, nowMs: now, bootDelayMs: 0 }),
  0,
);

// Completed 2h ago with 24h interval: wait remaining 22h (do not run on restart).
assert.equal(
  computeNextCatalogDelayMs({ intervalHours: 24, lastCompletedAtMs: now - 2 * HOUR, nowMs: now }),
  22 * HOUR,
);

// Completed 23h59m59s ago: floor at boot delay.
assert.equal(
  computeNextCatalogDelayMs({ intervalHours: 24, lastCompletedAtMs: now - (24 * HOUR - 1000), nowMs: now }),
  CATALOG_BOOT_DELAY_MS,
);

// Overdue (30h ago): run after boot delay (or immediately on timer tick).
assert.equal(
  computeNextCatalogDelayMs({ intervalHours: 24, lastCompletedAtMs: now - 30 * HOUR, nowMs: now }),
  CATALOG_BOOT_DELAY_MS,
);
assert.equal(
  computeNextCatalogDelayMs({ intervalHours: 24, lastCompletedAtMs: now - 30 * HOUR, nowMs: now, bootDelayMs: 0 }),
  0,
);

// Exact boundary (24h ago).
assert.equal(
  computeNextCatalogDelayMs({ intervalHours: 24, lastCompletedAtMs: now - 24 * HOUR, nowMs: now, bootDelayMs: 0 }),
  0,
);

// Clock skew backward (timestamp in the future): wait full interval.
assert.equal(
  computeNextCatalogDelayMs({ intervalHours: 24, lastCompletedAtMs: now + HOUR, nowMs: now }),
  24 * HOUR,
);

console.log("catalog-schedule tests passed");
