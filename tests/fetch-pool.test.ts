import test from "node:test";
import assert from "node:assert/strict";
import { resetFetchPool } from "../src/lib/fetch-pool";

const SYM = Symbol.for("undici.globalDispatcher.1");

test("resetFetchPool swaps the undici global dispatcher", async () => {
  // Ensure the global dispatcher exists (created lazily on first fetch).
  await fetch("data:text/plain,ok").catch(() => {});
  const g = globalThis as unknown as Record<symbol, unknown>;
  const before = g[SYM];
  resetFetchPool();
  const after = g[SYM];
  assert.ok(after, "dispatcher should still be usable");
  if (before) assert.notEqual(after, before);
});

test("resetFetchPool is safe when no dispatcher exists", () => {
  assert.doesNotThrow(() => resetFetchPool());
});
