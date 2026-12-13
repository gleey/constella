import assert from "node:assert/strict";
import { normalizeGeminiOutput, parseWithOpenAICompatible } from "../src/lib/gemini";
import { DEFAULT_EXTRACTION_SETTINGS } from "../src/lib/ai-config";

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

  // "target" alias: plain string and nested { name } object forms.
  const targetAliased = normalizeGeminiOutput(
    {
      relationships: [
        { target: "Go Gunhee", relationType: "Ally", validFrom: 2 },
        { target: { name: "Woo Jinchul" }, relationType: "Superior", validFrom: 4 },
        { target: { characterName: "Park Heejin" }, relationType: "Ally" },
        { target: { bogus: true }, relationType: "Ally" },
      ],
    },
    100,
  );
  assert.deepEqual(
    targetAliased.relationships.map((r) => r.targetName),
    ["Go Gunhee", "Woo Jinchul", "Park Heejin"],
  );

  // "targetCharacter" alias (laguna-style): plain string and nested forms.
  const targetCharacterAliased = normalizeGeminiOutput(
    {
      relationships: [
        { targetCharacter: "Beru", relationType: "Subordinate", validFrom: 80 },
        { target: { targetCharacter: "Igris" }, relationType: "Subordinate" },
      ],
    },
    100,
  );
  assert.deepEqual(
    targetCharacterAliased.relationships.map((r) => r.targetName),
    ["Beru", "Igris"],
  );

  // Empty OpenAI-compatible completions must fail over to the next model,
  // never normalize into the fabricated stub description.
  const realFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls++;
    const empty = fetchCalls !== 2;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [
          {
            message: {
              content: empty
                ? ""
                : JSON.stringify({
                    introducedAtChapter: 1,
                    relationships: [{ target: "Beru", relationType: "Subordinate", validFrom: 80 }],
                  }),
            },
          },
        ],
      }),
    } as unknown as Response;
  }) as typeof fetch;
  try {
    const rescued = await parseWithOpenAICompatible(
      "https://example.invalid/v1",
      "test-key",
      ["empty-model", "good-model"],
      "Sung Jinwoo",
      "prompt",
      179,
      "Test",
      DEFAULT_EXTRACTION_SETTINGS,
    );
    assert.equal(fetchCalls, 2, "empty content must not retry the same model");
    assert.deepEqual(rescued.relationships.map((r) => r.targetName), ["Beru"]);

    await assert.rejects(
      parseWithOpenAICompatible(
        "https://example.invalid/v1",
        "test-key",
        ["empty-model"],
        "Sung Jinwoo",
        "prompt",
        179,
        "Test",
        DEFAULT_EXTRACTION_SETTINGS,
      ),
      /gagal/,
    );
  } finally {
    globalThis.fetch = realFetch;
  }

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
  // No fabricated stub: empty stays empty (was "Debuted in the series.").
  assert.equal(empty.descriptions.length, 0);
  assert.equal(empty.relationships.length, 0);

  const junk = normalizeGeminiOutput({ phases: "nope", relationships: [null, "x", 3] }, 100);
  assert.equal(junk.relationships.length, 0);

  console.log("gemini-normalize tests passed");
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
