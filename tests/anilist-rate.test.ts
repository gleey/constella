import assert from "node:assert";
import { parseRetryAfterMs } from "../src/lib/anilist";

async function main() {
  assert.equal(parseRetryAfterMs(null), null);
  assert.equal(parseRetryAfterMs(""), null);
  assert.equal(parseRetryAfterMs("5"), 5000);
  assert.equal(parseRetryAfterMs("999"), 120_000);
  assert.equal(parseRetryAfterMs("not-a-date"), null);
  const futureDate = new Date(Date.now() + 5000).toUTCString();
  const parsedDate = parseRetryAfterMs(futureDate);
  assert.ok(parsedDate !== null && parsedDate > 0 && parsedDate <= 5000);

  // A 429 is retried once (honoring Retry-After: 0) and the next response wins.
  const { searchMedia } = await import("../src/lib/anilist");
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls++;
    if (calls === 1) {
      return new Response(JSON.stringify({ errors: [{ message: "Too Many Requests" }] }), {
        status: 429,
        headers: { "content-type": "application/json", "retry-after": "0" },
      });
    }
    return new Response(JSON.stringify({ data: { Page: { media: [] } } }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;

  try {
    const results = await searchMedia("unit-test");
    assert.deepEqual(results, []);
    assert.equal(calls, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }

  console.log("anilist-rate tests passed");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
