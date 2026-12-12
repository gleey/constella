/**
 * parsePromptWithProviders must dispatch through the admin-configured
 * provider chain (DB AiProviderConfig), not env vars. Fetch is stubbed:
 * if the first enabled provider is not openai-kind the test skips instead
 * of spending a real Gemini call.
 * Run: npx tsx -r dotenv/config tests/provider-chain.test.ts
 */
import assert from "node:assert";
import { getAiProviders } from "../src/lib/ai-config";
import {
  parsePromptWithProviders,
  getLlmRequestAttempts,
  resetLlmRequestAttempts,
} from "../src/lib/gemini";

async function main() {
  const providers = (await getAiProviders()).filter((p) => p.enabled && p.apiKey && p.models.length > 0);
  assert.ok(providers.length > 0, "need at least one enabled provider in DB/env fallback");
  const first = providers[0];
  if (first.kind !== "openai") {
    console.log(`provider-chain test skipped: first provider ${first.key} is ${first.kind}-kind (fetch stub cannot intercept SDK)`);
    return;
  }

  const canned = {
    choices: [{
      message: {
        content: JSON.stringify({
          introducedAtChapter: 1,
          descriptions: [{ text: "Stubbed description.", validFrom: 1, validUntil: null, isSensitive: false }],
          statuses: [{ status: "Alive", validFrom: 1, validUntil: null, isSensitive: false }],
          relationships: [],
          factions: [],
        }),
      },
    }],
  };

  const originalFetch = globalThis.fetch;
  let seenUrl = "";
  let seenModel = "";
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    seenUrl = String(url);
    const body = JSON.parse(String(init?.body ?? "{}")) as { model?: string };
    seenModel = body.model ?? "";
    return new Response(JSON.stringify(canned), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;

  try {
    resetLlmRequestAttempts();
    const result = await parsePromptWithProviders("test system", "test user", 100);
    assert.equal(result.descriptions.length, 1);
    assert.equal(result.descriptions[0].text, "Stubbed description.");
    assert.ok(seenUrl.includes("/chat/completions"), `expected chat completions URL, got ${seenUrl}`);
    assert.ok(first.models.includes(seenModel), `model ${seenModel} not in ${first.key} model list`);
    assert.equal(getLlmRequestAttempts(), 1, "exactly one real request attempt");
    console.log(`provider-chain tests passed (via ${first.key}/${seenModel})`);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
