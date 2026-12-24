/**
 * Fandom 429 hardening:
 * - every api.php request carries the SpoilerFreeMap User-Agent (without it
 *   Fandom/Cloudflare answers 429 even when the same URL is fine with it);
 * - dedicated category 429/5xx/network and mid-pagination failures throw
 *   FandomTransientError instead of returning a partial/empty roster;
 * - hub categories dedupe underscore/space spellings and a 429 arms a shared
 *   cooldown so later hub calls fail fast without more requests.
 * Run: npx tsx --test tests/fandom-transient.test.ts
 */
import assert from "node:assert";
import { test } from "node:test";
import {
  FandomTransientError,
  fetchFandomCategoryCharactersPaginated,
  resetFandomTransientCooldownForTests,
} from "../src/lib/fandom";

type FetchCall = { url: string; headers?: Record<string, string> };

const originalFetch = globalThis.fetch;

function mockFetch(handler: (call: FetchCall) => Response | Promise<Response>) {
  const calls: FetchCall[] = [];
  globalThis.fetch = (async (input: unknown, init?: { headers?: Record<string, string> }) => {
    const call = { url: String(input), headers: init?.headers };
    calls.push(call);
    return handler(call);
  }) as typeof fetch;
  return calls;
}

function apiPage(names: string[], cont?: string) {
  const pages = Object.fromEntries(
    names.map((name, i) => [String(i + 1), { title: name }]),
  );
  return Response.json({
    query: { pages },
    ...(cont ? { continue: { gcmcontinue: cont } } : {}),
  });
}

test("dedicated category sends User-Agent and reads the roster", async () => {
  const calls = mockFetch(() => apiPage(["Jinwoo Sung"]));
  try {
    const roster = await fetchFandomCategoryCharactersPaginated("solo-leveling", 500);
    assert.equal(roster.length, 1);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].headers?.["User-Agent"], "SpoilerFreeMap/1.0");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("dedicated category 429 throws and carries Retry-After cooldown", async () => {
  mockFetch(() => new Response("rate limited", {
    status: 429,
    headers: { "Retry-After": "90" },
  }));
  try {
    await assert.rejects(
      fetchFandomCategoryCharactersPaginated("towerofgod", 500),
      (err: unknown) => {
        assert.ok(err instanceof FandomTransientError);
        assert.equal(err.status, 429);
        assert.ok((err.retryAfterMs ?? 0) >= 89_000);
        return true;
      },
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("hub cooldown makes later hub roster calls fail fast (zero requests)", async () => {
  const calls = mockFetch(() => new Response("rate limited", { status: 429 }));
  try {
    await assert.rejects(
      fetchFandomCategoryCharactersPaginated("webtoon#Cooldown_Test_Series", 500),
      FandomTransientError,
    );
    const after429 = calls.length;
    await assert.rejects(
      fetchFandomCategoryCharactersPaginated("koreanwebtoons#Another_Series", 500),
      FandomTransientError,
    );
    assert.equal(calls.length, after429);
    // Wikitext fallback also respects the armed cooldown.
    const { fetchWikitext } = await import("../src/lib/fandom");
    await assert.rejects(
      fetchWikitext("webtoon", "Cooldown_Test_Series", { throwOnTransient: true }),
      FandomTransientError,
    );
    assert.equal(calls.length, after429);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("hub category spellings dedupe; wikitext 503 propagates", async () => {
  // The cooldown test above arms a shared 429 window; reset it so the hub
  // category fetches actually run.
  resetFandomTransientCooldownForTests();
  const categoryUrls: string[] = [];
  const calls = mockFetch((call) => {
    const url = new URL(call.url);
    if (url.searchParams.get("generator") === "categorymembers") {
      categoryUrls.push(url.searchParams.get("gcmtitle") ?? "");
      return apiPage([]);
    }
    return new Response("bad gateway", { status: 503 });
  });
  try {
    await assert.rejects(
      fetchFandomCategoryCharactersPaginated("webtoon#Dedupe_Test_Title", 500),
      (err: unknown) => {
        assert.ok(err instanceof FandomTransientError);
        assert.equal(err.status, 503);
        return true;
      },
    );
    assert.equal(categoryUrls.length, 2);
    assert.equal(new Set(categoryUrls.map((c) => c.replace(/_/g, " "))).size, 2);
    assert.equal(calls.length, 3);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
