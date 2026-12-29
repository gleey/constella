import assert from "node:assert/strict";
import {
  ALT_SOURCE_META,
  extractWikipediaCharactersSectionText,
  fetchBangumiCharacterRoster,
  parseBangumiCharacters,
  pickBangumiSubject,
} from "../src/lib/alt-sources";
import { SOURCE_CHAPTER_CAPABLE, SOURCE_LICENSES } from "../src/lib/provenance";

async function main() {
  // Parser: keeps valid rows, drops nameless rows, prefers large image.
  const parsed = parseBangumiCharacters([
    {
      id: 2358,
      name: "モンキー・D・ルフィ",
      images: { large: "https://img/l.jpg", medium: "https://img/m.jpg" },
    },
    { id: 1, name: "  ", images: {} },
    { name: "No Id", images: { grid: "https://img/g.jpg" } },
    "junk",
    null,
  ]);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].name, "モンキー・D・ルフィ");
  assert.equal(parsed[0].imageUrl, "https://img/l.jpg");
  assert.equal(parsed[0].externalId, "2358");
  assert.equal(parsed[1].imageUrl, "https://img/g.jpg");
  assert.equal(parsed[1].externalId, "");
  assert.deepEqual(parseBangumiCharacters({ data: [] }), []);
  assert.deepEqual(parseBangumiCharacters(null), []);

  // Subject picker: exact name/name_cn wins; unrelated first hit is rejected.
  const subjects = [
    { id: 111, name: "THE ART OF SOLO LEVELING", name_cn: "" },
    { id: 222, name: "Solo Leveling", name_cn: "我独自升级" },
  ];
  assert.equal(pickBangumiSubject(subjects, ["Solo Leveling"]), 222);
  assert.equal(pickBangumiSubject(subjects, ["我独自升级"]), 222);
  assert.equal(pickBangumiSubject(subjects, ["Totally Different"]), null);
  assert.equal(pickBangumiSubject([], ["Solo Leveling"]), null);

  // Role guards: roster-only sources are never chapter-capable.
  assert.equal(ALT_SOURCE_META.bangumi.chapterCapable, false);
  assert.equal(ALT_SOURCE_META.tenrai.chapterCapable, false);
  assert.equal(ALT_SOURCE_META.kitsu.chapterCapable, false);
  assert.equal(ALT_SOURCE_META.wikipedia.chapterCapable, true);
  assert.equal(SOURCE_CHAPTER_CAPABLE.bangumi, false);
  assert.equal(SOURCE_LICENSES.tenrai, "gray");
  assert.equal(SOURCE_LICENSES.fandom, "CC-BY-SA-3.0");

  // Endpoint (Blocker 3): POST /v0/search/subjects + filter.type=[1]; the
  // legacy ?subject_type=1 param is ignored by the API and must not reappear.
  const seenUrls: string[] = [];
  const seenBodies: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    seenUrls.push(u);
    if (init?.body) seenBodies.push(String(init.body));
    const payload = u.includes("/subjects/975/characters")
      ? [{ id: 2358, name: "モンキー・D・ルフィ", images: { large: "https://img/l.jpg" } }]
      : { data: [{ id: 975, name: "ONE PIECE", name_cn: "" }] };
    return { ok: true, json: async () => payload } as Response;
  }) as typeof fetch;
  try {
    const roster = await fetchBangumiCharacterRoster("ONE PIECE", [], 5);
    assert.equal(roster.length, 1);
    assert.equal(roster[0].externalId, "2358");
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.ok(seenUrls.some((u) => u.includes("/v0/search/subjects")), seenUrls.join(","));
  assert.ok(!seenUrls.some((u) => u.includes("subject_type")), seenUrls.join(","));
  assert.ok(seenBodies.some((b) => b.includes('"type":[1]')), seenBodies.join(","));

  // Wikipedia prose layout (wave-2 pilot): whole Characters section is mined
  // when there are no per-character headings/definition lists.
  const proseArticle = [
    "Intro paragraph about the series with enough length to be realistic filler text here.",
    "== Plot ==",
    "Plot text that must not leak into the characters section at all, filler filler filler.",
    "== Characters ==",
    "'''Ren Aoki''' is the protagonist, a student who transfers schools in spring and meets everyone.",
    "=== Supporting ===",
    "Mio Tanaka is his classmate and friend who helps him join the newspaper club in episode two.",
    "== Reception ==",
    "Reception text must be excluded because it sits after the characters section ends here.",
    "",
  ].join("\n");
  const proseSection = extractWikipediaCharactersSectionText(proseArticle) ?? "";
  assert.ok(proseSection.includes("Ren Aoki"), "prose section keeps Ren Aoki");
  assert.ok(proseSection.includes("Mio Tanaka"), "prose section keeps level-3 subsection");
  assert.ok(!proseSection.includes("Plot text"), "prose section stops before Plot leakage");
  assert.ok(!proseSection.includes("Reception text"), "prose section stops at next level-2 heading");
  assert.equal(extractWikipediaCharactersSectionText("== Plot ==\nNo characters heading here at all."), null);
  assert.equal(extractWikipediaCharactersSectionText("== Characters ==\nToo short."), null);

  console.log("bangumi-roster tests passed");
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
