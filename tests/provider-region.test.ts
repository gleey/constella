import assert from "node:assert";
import { DEFAULT_EXTRACTION_SETTINGS } from "../src/lib/ai-config";
import {
  getLlmRequestAttempts,
  isRegionBlockedMessage,
  parseWithOpenAICompatible,
  resetLlmRequestAttempts,
} from "../src/lib/gemini";

async function main() {
  assert.equal(
    isRegionBlockedMessage('{"error":{"code":400,"message":"User location is not supported for the API use.","status":"FAILED_PRECONDITION"}}'),
    true,
  );
  assert.equal(isRegionBlockedMessage('{"error":{"message":"region blocked","type":"region_blocked","code":"region_blocked"}}'), true);
  assert.equal(isRegionBlockedMessage("EAI_AGAIN api.example"), false);

  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls++;
    return new Response(
      JSON.stringify({ error: { message: "region blocked", type: "region_blocked", code: "region_blocked" } }),
      { status: 403 },
    );
  }) as typeof fetch;

  try {
    resetLlmRequestAttempts();
    await assert.rejects(
      () =>
        parseWithOpenAICompatible(
          "https://example.test/v1",
          "k",
          ["m1", "m2"],
          "Test",
          "prompt",
          10,
          "TokenHarbor",
          DEFAULT_EXTRACTION_SETTINGS,
        ),
      /region_blocked/,
    );
    assert.equal(calls, 1, "region block must skip remaining models");
    assert.equal(getLlmRequestAttempts(), 1);
    console.log("provider-region tests passed");
  } finally {
    globalThis.fetch = originalFetch;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
