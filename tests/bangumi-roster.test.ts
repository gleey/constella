import assert from "node:assert/strict";
import {
  ALT_SOURCE_META,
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
  assert.equal(ALT_SOURCE_META.jikan.chapterCapable, false);
  assert.equal(ALT_SOURCE_META.kitsu.chapterCapable, false);
  assert.equal(ALT_SOURCE_META.wikipedia.chapterCapable, true);
  assert.equal(SOURCE_CHAPTER_CAPABLE.bangumi, false);
  assert.equal(SOURCE_LICENSES.jikan, "gray");
  assert.equal(SOURCE_LICENSES.fandom, "CC-BY-SA-3.0");

  console.log("bangumi-roster tests passed");
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
