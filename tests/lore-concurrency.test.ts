import assert from "node:assert/strict";
import { getLoreSyncConcurrency, runWithConcurrency } from "../src/lib/background-sync";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  // Bounded pool: in-flight never exceeds the limit, all items complete.
  let inFlight = 0;
  let maxInFlight = 0;
  const done: number[] = [];
  await runWithConcurrency([0, 1, 2, 3, 4, 5], 3, async (i) => {
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await sleep(10);
    inFlight--;
    done.push(i);
  });
  assert.equal(maxInFlight, 3);
  assert.deepEqual([...done].sort((a, b) => a - b), [0, 1, 2, 3, 4, 5]);

  // Concurrency 1 = strictly sequential, in order (legacy behavior).
  const order: number[] = [];
  await runWithConcurrency([2, 0, 1], 1, async (i) => {
    await sleep(1);
    order.push(i);
  });
  assert.deepEqual(order, [2, 0, 1]);

  // Empty list resolves immediately.
  await runWithConcurrency([], 3, async () => {
    throw new Error("must not run");
  });

  // Env parsing: default 2, clamped 1-5, garbage falls back to default.
  const prev = process.env.LORE_SYNC_CONCURRENCY;
  try {
    delete process.env.LORE_SYNC_CONCURRENCY;
    assert.equal(getLoreSyncConcurrency(), 2);
    process.env.LORE_SYNC_CONCURRENCY = "1";
    assert.equal(getLoreSyncConcurrency(), 1);
    process.env.LORE_SYNC_CONCURRENCY = "99";
    assert.equal(getLoreSyncConcurrency(), 5);
    process.env.LORE_SYNC_CONCURRENCY = "0";
    assert.equal(getLoreSyncConcurrency(), 1);
    process.env.LORE_SYNC_CONCURRENCY = "abc";
    assert.equal(getLoreSyncConcurrency(), 2);
  } finally {
    if (prev === undefined) delete process.env.LORE_SYNC_CONCURRENCY;
    else process.env.LORE_SYNC_CONCURRENCY = prev;
  }

  console.log("lore-concurrency tests passed");
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
