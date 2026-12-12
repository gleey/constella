import assert from "node:assert/strict";
import { normalizeGeminiOutput } from "../src/lib/gemini";

async function main() {
  // Alias rescue: models that emit "characterName" instead of "targetName"
  // previously lost every relationship to the empty-name filter.
  const aliased = normalizeGeminiOutput(
    {
      introducedAtChapter: 1,
      relationships: [
        { characterName: "Yoo Jinho", relationType: "Friend", validFrom: 3 },
        { targetName: "Jinah Sung", relationType: "Brother / Sister", validFrom: 1 },
      ],
    },
    100,
  );
  assert.deepEqual(
    aliased.relationships.map((r) => r.targetName),
    ["Yoo Jinho", "Jinah Sung"],
  );

  // Nested phases flattened: phase-as-description/status, child arrays with
  // inherited bounds, own bounds win over inherited ones.
  const nested = normalizeGeminiOutput(
    {
      introducedAtChapter: 1,
      phases: [
        {
          validFrom: 1,
          validUntil: 50,
          text: "Weak hunter era.",
          status: "Alive",
          relationships: [{ characterName: "Choi Jong-In", relationType: "Rival" }],
          factions: [{ factionName: "Hunters Guild" }],
        },
        {
          validFrom: 50,
          descriptions: [{ text: "Shadow Monarch era." }],
          relationships: [{ targetName: "Beru", relationType: "Subordinate", validFrom: 80 }],
        },
      ],
    },
    179,
  );
  assert.equal(nested.descriptions.length, 2);
  assert.equal(nested.descriptions[0].text, "Weak hunter era.");
  assert.equal(nested.descriptions[0].validFrom, 1);
  assert.equal(nested.descriptions[0].validUntil, 50);
  assert.equal(nested.descriptions[1].text, "Shadow Monarch era.");
  assert.equal(nested.descriptions[1].validFrom, 50); // inherited from phase
  assert.deepEqual(nested.statuses.map((s) => s.status), ["Alive"]);
  assert.equal(nested.statuses[0].validUntil, 50); // inherited from phase
  assert.deepEqual(
    nested.relationships.map((r) => `${r.targetName}@${r.validFrom}`),
    ["Choi Jong-In@1", "Beru@80"], // first inherits phase bound, second keeps own
  );
  assert.equal(nested.factions.length, 1);
  assert.equal(nested.factions[0].factionName, "Hunters Guild");
  assert.equal(nested.factions[0].validFrom, 1);
  assert.equal(nested.factions[0].validUntil, 50);

  // Canonical flat shape untouched; empty input still gets sane defaults.
  const canonical = normalizeGeminiOutput(
    {
      introducedAtChapter: 5,
      descriptions: [{ text: "Debut.", validFrom: 5, validUntil: null, isSensitive: false }],
      relationships: [{ targetName: "A", relationType: "Enemy", validFrom: 5, validUntil: null, isSensitive: false }],
    },
    100,
  );
  assert.equal(canonical.descriptions.length, 1);
  assert.equal(canonical.relationships.length, 1);

  const empty = normalizeGeminiOutput({}, 100);
  assert.equal(empty.descriptions.length, 1);
  assert.equal(empty.relationships.length, 0);

  const junk = normalizeGeminiOutput({ phases: "nope", relationships: [null, "x", 3] }, 100);
  assert.equal(junk.relationships.length, 0);

  console.log("gemini-normalize tests passed");
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
