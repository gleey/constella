/**
 * Unit checks for relation categorisation (no DB needed).
 * Run: npx tsx tests/relations.test.ts
 */
import assert from "node:assert/strict";
import {
  relationCategory,
  relationCategoryColor,
  RELATION_CATEGORIES,
  relationTypesFor,
  relationViewFor,
} from "../src/lib/relations";

const cases: [string, string][] = [
  ["Father / Son", "family"],
  ["Mother / Daughter", "family"],
  ["Brother / Sister", "family"],
  ["Husband / Wife", "family"],
  ["Adoptive Father", "family"],
  ["Stepmother", "family"],
  ["Twin Brother", "family"],
  ["Enemy", "enemy"],
  ["Rival", "enemy"],
  ["Nemesis", "enemy"],
  ["Archenemy", "other"], // word-boundary: not a listed token
  ["Friend", "friend"],
  ["Allies", "friend"],
  ["Partner", "friend"],
  ["Master / Disciple", "friend"],
  ["Guild Member", "friend"],
  ["Sworn Brother", "family"], // family wins over friend
  ["Love Interest", "other"],
  ["Stranger", "other"],
  ["Ally", "friend"],
  ["", "other"],
];

let failures = 0;
for (const [input, expected] of cases) {
  try {
    assert.equal(relationCategory(input), expected, `relationCategory(${JSON.stringify(input)})`);
  } catch (err) {
    failures++;
    console.error(`FAIL ${JSON.stringify(input)} → expected ${expected}:`, (err as Error).message);
  }
}

// null/undefined must not throw
assert.equal(relationCategory(null), "other");
assert.equal(relationCategory(undefined), "other");

// every category has a distinct colour and a label
assert.equal(new Set(RELATION_CATEGORIES.map((c) => c.color)).size, RELATION_CATEGORIES.length);
for (const c of RELATION_CATEGORIES) {
  assert.match(c.color, /^#[0-9a-f]{6}$/i);
  assert.ok(c.label.length > 0);
  assert.equal(relationCategoryColor(c.id === "other" ? "Whatever" : c.label), c.color);
}

// Directional labels: each endpoint sees its own outgoing row when present.
const couple = {
  source: "tomodachi",
  target: "kiriko",
  relationType: "Wife",
  isSensitive: false,
  relationTypes: [
    { type: "Wife", isSensitive: false, source: "tomodachi", target: "kiriko" },
    { type: "Husband", isSensitive: false, source: "kiriko", target: "tomodachi" },
  ],
};
assert.deepEqual(relationTypesFor(couple, "tomodachi"), [{ type: "Wife", isSensitive: false }]);
assert.deepEqual(relationTypesFor(couple, "kiriko"), [{ type: "Husband", isSensitive: false }]);
assert.deepEqual(relationViewFor(couple, "tomodachi"), {
  label: "Wife",
  flipped: false,
  isSensitive: false,
});
assert.deepEqual(relationViewFor(couple, "kiriko"), {
  label: "Husband",
  flipped: true,
  isSensitive: false,
});

// One stored direction only: the other endpoint gets the reciprocal label.
const oneWayWife = {
  ...couple,
  relationTypes: [{ type: "Wife", isSensitive: false, source: "tomodachi", target: "kiriko" }],
};
assert.deepEqual(relationTypesFor(oneWayWife, "kiriko"), [{ type: "Husband", isSensitive: false }]);
assert.equal(relationViewFor(oneWayWife, "kiriko").flipped, true);

// Symmetric labels stay put textually, but highlighted arrows still turn outward.
const ally = {
  source: "a",
  target: "b",
  relationType: "Ally",
  isSensitive: false,
  relationTypes: [{ type: "Ally", isSensitive: false, source: "a", target: "b" }],
};
assert.deepEqual(relationTypesFor(ally, "b"), [{ type: "Ally", isSensitive: false }]);
assert.equal(relationViewFor(ally, "b").flipped, true);

// Pair labels swap sides; sensitivity follows the directed row.
const pairLabel = {
  source: "a",
  target: "b",
  relationType: "Husband / Wife",
  isSensitive: true,
  relationTypes: [{ type: "Husband / Wife", isSensitive: true, source: "a", target: "b" }],
};
assert.deepEqual(relationTypesFor(pairLabel, "b"), [{ type: "Wife / Husband", isSensitive: true }]);
assert.equal(relationViewFor(pairLabel, "b").isSensitive, true);

console.log(`relations: ${cases.length + 2 + RELATION_CATEGORIES.length * 3 + 10} checks, ${failures} failed`);
process.exit(failures > 0 ? 1 : 0);
