import assert from "node:assert/strict";
import {
  normalizeGeminiOutput,
  parseWithOpenAICompatible,
  isTimeoutMessage,
  noteNetworkFailure,
  noteLlmSuccess,
  getNetworkFailures,
  getConsecutiveNetworkFailures,
  resetNetworkFailures,
  isNetworkAbortError,
  resetLlmRequestAttempts,
  getLlmRequestAttempts,
  setLlmAttemptLimit,
  resetDailyCapCooldowns,
} from "../src/lib/gemini";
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

  // Hard daily cap (429 daily_cap) must fail over immediately instead of
  // sleeping/retrying the capped model three times per character.
  const realFetchDaily = globalThis.fetch;
  const realSetTimeout = globalThis.setTimeout;
  let cappedCalls = 0;
  let fallbackCalls = 0;
  let sleepCalls = 0;
  globalThis.setTimeout = ((fn: (...args: unknown[]) => void) => {
    sleepCalls++;
    fn();
    return 0;
  }) as unknown as typeof setTimeout;
  globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { model?: string };
    if (body.model === "capped-model") {
      cappedCalls++;
      return new Response(
        JSON.stringify({
          code: "daily_cap",
          message: "Per-user daily cap of $0.50 reached; resets at UTC midnight",
          error: { message: "Per-user daily cap of $0.50 reached; resets at UTC midnight" },
        }),
        { status: 429, headers: { "Content-Type": "application/json" } },
      );
    }
    fallbackCalls++;
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                introducedAtChapter: 1,
                descriptions: [
                  { text: "Fallback model lore.", validFrom: 1, validUntil: null, isSensitive: false },
                ],
                statuses: [],
                relationships: [],
                factions: [],
              }),
            },
          },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }) as typeof fetch;
  try {
    resetDailyCapCooldowns();
    resetLlmRequestAttempts();
    const dailyResult = await parseWithOpenAICompatible(
      "https://example.invalid/v1",
      "test-key",
      ["capped-model", "good-model"],
      "Sung Jinwoo",
      "prompt",
      179,
      "Test",
      DEFAULT_EXTRACTION_SETTINGS,
    );
    assert.equal(cappedCalls, 1, "daily_cap model must not be retried");
    assert.equal(fallbackCalls, 1, "fallback model must be used once");
    assert.equal(sleepCalls, 0, "daily_cap must not sleep/retry");
    assert.equal(dailyResult.descriptions[0].text, "Fallback model lore.");
    // Second character must skip the capped model without spending an attempt.
    await parseWithOpenAICompatible(
      "https://example.invalid/v1",
      "test-key",
      ["capped-model", "good-model"],
      "Cha Hae-In",
      "prompt",
      179,
      "Test",
      DEFAULT_EXTRACTION_SETTINGS,
    );
    assert.equal(cappedCalls, 1, "daily_cap cooldown must skip capped model across characters");
    assert.equal(fallbackCalls, 2, "fallback model must serve subsequent characters");
    assert.equal(getLlmRequestAttempts(), 3, "cooldown skip must not consume an attempt");
  } finally {
    resetDailyCapCooldowns();
    globalThis.fetch = realFetchDaily;
    globalThis.setTimeout = realSetTimeout;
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
  assert.equal(empty.noInfo, true, "empty extraction is a no-info marker");

  // P1: meta narration, volume synopses, and no-info admissions are dropped.
  const junkDescs = normalizeGeminiOutput(
    {
      introducedAtChapter: 1,
      descriptions: [
        { text: "The supplied wikitext describes a swordsman.", validFrom: 1 },
        { text: "This volume of the manga adaptation collects chapters 1-12.", validFrom: 1 },
        { text: "The page does not contain character details.", validFrom: 1 },
      ],
    },
    100,
    "Junk",
  );
  assert.equal(junkDescs.descriptions.length, 0);
  assert.equal(junkDescs.noInfo, true);

  // Relationships without descriptions are still usable lore (not NO-INFO).
  const relOnly = normalizeGeminiOutput(
    {
      introducedAtChapter: 2,
      relationships: [{ targetName: "A", relationType: "Ally", validFrom: 2 }],
    },
    100,
  );
  assert.equal(relOnly.descriptions.length, 0);
  assert.equal(relOnly.relationships.length, 1);
  assert.equal(relOnly.noInfo, false);

  // P1/N11: a trailing light meta sentence is trimmed, real lore survives.
  const lightMeta = normalizeGeminiOutput(
    {
      introducedAtChapter: 1,
      descriptions: [
        { text: "He leads the guild from the shadows. Not detailed in this source.", validFrom: 1 },
      ],
    },
    100,
  );
  assert.equal(lightMeta.descriptions[0].text, "He leads the guild from the shadows.");
  assert.equal(lightMeta.noInfo, false);

  const junk = normalizeGeminiOutput({ phases: "nope", relationships: [null, "x", 3] }, 100);
  assert.equal(junk.relationships.length, 0);

  // Master plan D10/1.2: degenerate intervals (validUntil <= validFrom) are
  // discarded for statuses/relations/factions — never stretched open-ended —
  // while descriptions keep the validFrom + 20 repair (text = one paid call).
  const degenerate = normalizeGeminiOutput(
    {
      introducedAtChapter: 10,
      descriptions: [
        { text: "Kept.", validFrom: 10, validUntil: 10 },
        { text: "Also kept.", validFrom: 10, validUntil: 5 },
      ],
      statuses: [
        { status: "Alive", validFrom: 10, validUntil: 10 },
        { status: "Deceased", validFrom: 10, validUntil: 40 },
      ],
      relationships: [
        { targetName: "Dropped", relationType: "Enemy", validFrom: 10, validUntil: 9 },
        { targetName: "Kept", relationType: "Friend", validFrom: 10, validUntil: 11 },
        { targetName: "Open", relationType: "Ally", validFrom: 10, validUntil: null },
      ],
      factions: [{ factionName: "Bad", validFrom: 10, validUntil: 10 }],
    },
    100,
  );
  assert.deepEqual(
    degenerate.descriptions.map((d) => d.validUntil),
    [30, 30],
    "descriptions keep validFrom + 20 repair",
  );
  assert.deepEqual(
    degenerate.statuses.map((s) => s.status),
    ["Deceased"],
    "degenerate status discarded, valid one kept",
  );
  assert.deepEqual(
    degenerate.relationships.map((r) => r.targetName),
    ["Kept", "Open"],
    "degenerate relationship discarded, open-ended kept",
  );
  assert.equal(degenerate.factions.length, 0, "degenerate faction discarded");

  // All-degenerate statuses fall back to the default Alive row (existing rule).
  const allDegenerate = normalizeGeminiOutput(
    { introducedAtChapter: 3, statuses: [{ status: "Deceased", validFrom: 3, validUntil: 3 }] },
    100,
  );
  assert.deepEqual(allDegenerate.statuses.map((s) => s.status), ["Alive"]);

  // Master plan 1.6/T10: every provider timeout spelling is recognized.
  for (const m of [
    "POST host timed out after 70000ms",
    "request timed out",
    "Gemini timeout (70000ms)",
    "read ETIMEDOUT",
    "TimeoutError: aborted",
  ]) {
    assert.equal(isTimeoutMessage(m), true, `should recognize: ${m}`);
  }
  assert.equal(isTimeoutMessage("Quota exceeded 429"), false);

  // P0.6: 12 consecutive network failures abort with a tagged error without
  // touching the attempts cap; a single success resets the streak.
  resetNetworkFailures();
  resetLlmRequestAttempts();
  setLlmAttemptLimit(600);
  for (let i = 0; i < 11; i++) noteNetworkFailure("getaddrinfo EAI_AGAIN api.example");
  assert.equal(getConsecutiveNetworkFailures(), 11);
  noteLlmSuccess();
  assert.equal(getConsecutiveNetworkFailures(), 0);
  for (let i = 0; i < 11; i++) noteNetworkFailure("getaddrinfo EAI_AGAIN api.example");
  assert.throws(
    () => noteNetworkFailure("getaddrinfo EAI_AGAIN api.example"),
    (err: unknown) => isNetworkAbortError(err),
  );
  assert.equal(getNetworkFailures(), 23);

  resetNetworkFailures();
  resetLlmRequestAttempts();
  setLlmAttemptLimit(600);
  const realFetch2 = globalThis.fetch;
  globalThis.fetch = (async () => {
    throw new Error("getaddrinfo EAI_AGAIN api.example");
  }) as typeof fetch;
  try {
    const models = Array.from({ length: 12 }, (_, i) => `m${i}`);
    await assert.rejects(
      parseWithOpenAICompatible(
        "https://example.invalid/v1",
        "test-key",
        models,
        "Junk",
        "prompt",
        100,
        "Net",
        DEFAULT_EXTRACTION_SETTINGS,
      ),
      (err: unknown) => isNetworkAbortError(err),
    );
  } finally {
    globalThis.fetch = realFetch2;
  }
  assert.equal(getLlmRequestAttempts(), 12, "abort trips at the 12th failure, cap not exhausted");
  setLlmAttemptLimit(null);
  resetNetworkFailures();

  console.log("gemini-normalize tests passed");
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
