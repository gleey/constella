import assert from "node:assert";
import { cleanWikitextForLLM } from "../src/lib/fandom";

// A page whose prose headings are not in the high-signal list must keep its
// body instead of being replaced by a tiny infobox-relationships slice.
const unmatchedPage =
  "{{Infobox character|name=Hayden}}\n== Early Life ==\n" +
  "Hayden was born in the northern valley and trained with the royal guard. ".repeat(60);
const unmatchedClean = cleanWikitextForLLM(unmatchedPage, 12000);
assert.ok(unmatchedClean.includes("Early Life"), "unmatched section heading preserved");
assert.ok(unmatchedClean.includes("trained with the royal guard"), "unmatched section body preserved");
assert.ok(
  unmatchedClean.length >= unmatchedPage.replace(/<!--[\s\S]*?-->/g, "").trim().length * 0.9,
  "small high-signal slice does not truncate the full page",
);

// When selected sections carry most of the page, unrelated sections are still
// dropped as before.
const structuredPage =
  "== History ==\n" +
  "History paragraph about the character. ".repeat(40) +
  "\n== Trivia ==\n" +
  "Unrelated trivia detail. ".repeat(20);
const structuredClean = cleanWikitextForLLM(structuredPage, 12000);
assert.ok(structuredClean.includes("History paragraph"), "history retained");
assert.ok(!structuredClean.includes("Unrelated trivia detail"), "trivia still dropped");

// A long page with a small high-signal slice keeps the selected sections first
// within the caller's maxChars budget.
const longPage =
  "== Origins ==\n" +
  "Origin lore sentence. ".repeat(300) +
  "\n== History ==\n" +
  "History lore sentence. ".repeat(30);
const longClean = cleanWikitextForLLM(longPage, 600);
assert.equal(longClean.length, 600);
assert.ok(longClean.startsWith("== History =="), "high-signal section prioritized");

// Hard cap is still enforced for command output safety.
assert.equal(cleanWikitextForLLM("x".repeat(9000), 1000).length, 1000);

console.log("clean-wikitext tests passed");
