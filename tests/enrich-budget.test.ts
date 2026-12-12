/**
 * Global LLM budget (Blocker 1): one shared counter across series must cap
 * the whole run. Run: npx tsx tests/enrich-budget.test.ts
 */
import assert from "node:assert";
import { consumeBudget, type LlmBudget } from "../scripts/enrich-all";

// Two "series" share one budget object with cap 2 → total calls stay ≤ 2.
const shared: LlmBudget = { calls: 0, exhausted: false };
assert.equal(consumeBudget(shared, 2), false); // series A, call 1
assert.equal(consumeBudget(shared, 2), false); // series A, call 2
assert.equal(consumeBudget(shared, 2), true); // series B blocked immediately
assert.equal(shared.calls, 2);
assert.equal(shared.exhausted, true);

// Zero is a real budget, not "unlimited".
const zero: LlmBudget = { calls: 0, exhausted: false };
assert.equal(consumeBudget(zero, 0), true);
assert.equal(zero.calls, 0);

// Undefined = unlimited (still counted for reporting).
const open: LlmBudget = { calls: 0, exhausted: false };
for (let i = 0; i < 5; i++) assert.equal(consumeBudget(open, undefined), false);
assert.equal(open.calls, 5);
assert.equal(open.exhausted, false);

console.log("enrich-budget tests passed");
process.exit(0);
