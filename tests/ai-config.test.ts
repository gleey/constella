import assert from "node:assert/strict";
import { encryptApiKey, getAiProvider, getAiProviders, maskKey, normalizeExtractionSettings, DEFAULT_EXTRACTION_SETTINGS, saveAiProviders, type AiProviderInput } from "../src/lib/ai-config";
import { prisma } from "../src/lib/prisma";

async function main() {
  // Encryption round-trip shape: v1.iv.tag.ciphertext, no plaintext leakage.
  const enc = encryptApiKey("sk-test-secret-1234");
  assert.match(enc, /^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  assert.ok(!enc.includes("sk-test"));
  assert.equal(maskKey("sk-test-secret-1234"), "••••1234");
  assert.equal(maskKey(null), null);

  // Extraction settings: defaults, clamping, string coercion.
  assert.deepEqual(normalizeExtractionSettings(null), DEFAULT_EXTRACTION_SETTINGS);
  assert.deepEqual(normalizeExtractionSettings({}), DEFAULT_EXTRACTION_SETTINGS);
  const clamped = normalizeExtractionSettings({
    temperature: 5, maxTokens: "999999", promptChars: 10, geminiTimeoutSec: 0, requestTimeoutSec: "abc",
  });
  assert.equal(clamped.temperature, 1);
  assert.equal(clamped.maxTokens, 65536);
  assert.equal(clamped.promptChars, 2000);
  assert.equal(clamped.geminiTimeoutSec, 5);
  assert.equal(clamped.requestTimeoutSec, DEFAULT_EXTRACTION_SETTINGS.requestTimeoutSec);
  assert.equal(normalizeExtractionSettings({ temperature: "0" }).temperature, 0);

  // Save a scratch provider and read it back through the resolver, then clean up.
  const key = `test-provider-${Date.now()}`;
  // saveAiProviders is full-list replace: carry existing providers along.
  const base: AiProviderInput[] = (await getAiProviders()).map((p) => ({
    key: p.key, label: p.label, kind: p.kind, baseUrl: p.baseUrl,
    models: p.models, enabled: p.enabled, apiKeyEnv: p.key === "gemini" ? "GEMINI_API_KEY" : p.key === "groq" ? "GROQ_API_KEY" : p.key === "openrouter" ? "OPENROUTER_API_KEY" : null,
  }));
  const withScratch = (patch: Partial<AiProviderInput>): AiProviderInput[] => [
    ...base,
    {
      key, label: "Test Provider", kind: "openai",
      baseUrl: "https://example.invalid/v1", models: ["m1", "m2"],
      enabled: true, apiKey: "sk-scratch-9876", ...patch,
    },
  ];
  try {
    await saveAiProviders(withScratch({}));
    const got = await getAiProvider(key);
    assert.equal(got?.label, "Test Provider");
    assert.equal(got?.apiKey, "sk-scratch-9876");
    assert.equal(got?.apiKeySource, "db");
    assert.deepEqual(got?.models, ["m1", "m2"]);

    // Empty apiKey keeps stored key.
    await saveAiProviders(withScratch({ models: ["m1"], enabled: false, apiKey: undefined }));
    const kept = await getAiProvider(key);
    assert.equal(kept?.apiKey, "sk-scratch-9876");
    assert.equal(kept?.enabled, false);
  } finally {
    await prisma.aiProviderConfig.deleteMany({ where: { key } });
  }
  console.log("ai-config tests passed");
}

main()
  .catch((err) => { console.error(err); process.exit(1); })
  .finally(() => prisma.$disconnect());
