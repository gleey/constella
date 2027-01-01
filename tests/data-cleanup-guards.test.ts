import assert from "node:assert/strict";
import test from "node:test";
import {
  isEmptyWrongWikiHusk,
  shouldMergeDuplicateGroup,
} from "../src/lib/data-cleanup-guards";

const counts = (overrides = {}) => ({
  descriptions: 0,
  statuses: 0,
  factionMemberships: 0,
  sourceRelations: 0,
  targetRelations: 0,
  sourceProvenance: 0,
  ...overrides,
});

test("wrong-wiki portraits are deleted only when every lore dependency is empty", () => {
  const candidate = {
    name: "Foreign Name",
    aliases: [],
    imageUrl: "https://static.wikia.nocookie.net/castletv/images/foreign.jpg",
    _count: counts(),
  };
  assert.equal(isEmptyWrongWikiHusk(candidate, "castletv", new Set(["foreign name"])), true);
  for (const field of Object.keys(counts())) {
    assert.equal(
      isEmptyWrongWikiHusk({ ...candidate, _count: counts({ [field]: 1 }) }, "castletv", new Set(["foreign name"])),
      false,
      `${field} must protect the character`,
    );
  }
  assert.equal(isEmptyWrongWikiHusk({ ...candidate, aliases: ["Original Name"] }, "castletv", new Set(["foreign name"])), false);
});

test("explicit foreign names also require an empty portrait and no dependencies", () => {
  const candidate = {
    name: "Dan Tonelli",
    aliases: [],
    imageUrl: "",
    _count: counts(),
  };
  assert.equal(isEmptyWrongWikiHusk(candidate, "castletv", new Set(["dan tonelli"])), true);
  assert.equal(isEmptyWrongWikiHusk({ ...candidate, imageUrl: "https://s4.anilist.co/valid.jpg" }, "castletv", new Set(["dan tonelli"])), false);
  assert.equal(isEmptyWrongWikiHusk({ ...candidate, name: "Valid Character" }, "castletv", new Set(["dan tonelli"])), false);
});

test("Wind Breaker and Requiem character groups never merge", () => {
  assert.equal(shouldMergeDuplicateGroup("Wind Breaker", ["Haruka Sakura", "Sakura Haruka"]), false);
  assert.equal(shouldMergeDuplicateGroup("Requiem of the Rose King", ["Richard", "Richard"]), false);
});

test("reviewed-distinct groups survive markup normalization", () => {
  assert.equal(
    shouldMergeDuplicateGroup("Attack on Titan: No Regrets", ["<big>Titan (Attack on Avengers)</big>", "Attack Titan (Attack on Avengers)"]),
    false,
  );
});

test("single-token markup variants merge only when identical after cleaning", () => {
  assert.equal(shouldMergeDuplicateGroup("Example", ["<big>Beru</big>", "Beru"]), true);
  assert.equal(shouldMergeDuplicateGroup("Example", ["<big>Edward</big>", "Richard"]), false);
});

test("reviewed-distinct names remain eligible in unrelated media", () => {
  assert.equal(
    shouldMergeDuplicateGroup("Unrelated Media", ["Titan (Attack on Avengers)", "Attack Titan (Attack on Avengers)"]),
    true,
  );
});
