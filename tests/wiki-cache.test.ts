/**
 * Regression: legacy `null` entries in .wiki-subdomain-cache.json used to pin
 * every previously-failed series to "no Fandom wiki" forever. Legacy nulls and
 * expired negative entries must be retried; unexpired negative entries may
 * short-circuit without network.
 * Run: npx tsx -r dotenv/config tests/wiki-cache.test.ts
 */
import assert from "node:assert";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

async function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "constella-wiki-cache-"));
  const future = Date.now() + 60 * 60 * 1000;
  const past = Date.now() - 60 * 60 * 1000;
  fs.writeFileSync(
    path.join(tmpDir, ".wiki-subdomain-cache.json"),
    JSON.stringify({
      // Legacy permanent miss — must be ignored so KNOWN mapping resolves.
      "the frozen player returns::0": null,
      // Expired negative entry — must retry and hit the KNOWN mapping.
      "return of the frozen player::0": { miss: true, until: past },
      // Unexpired negative entry — must short-circuit without fetching.
      "no wiki here::0": { miss: true, until: future },
      // Positive entry remains usable without network.
      "flashlight::0": "flashlight",
    }),
  );
  process.chdir(tmpDir);

  const { resolveFandomWikiSubdomain } = await import("../src/lib/fandom");

  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    throw new Error("network should not be called for cached entries");
  }) as typeof fetch;
  try {
    assert.equal(await resolveFandomWikiSubdomain("The Frozen Player Returns"), "rfp");
    assert.equal(await resolveFandomWikiSubdomain("Return of the Frozen Player"), "rfp");
    assert.equal(await resolveFandomWikiSubdomain("No Wiki Here"), null);
    assert.equal(await resolveFandomWikiSubdomain("FlashLight"), "flashlight");
  } finally {
    globalThis.fetch = originalFetch;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log("wiki-cache tests passed");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
