import assert from "node:assert/strict";
import test from "node:test";
import {
  ALT_SOURCE_META,
  fetchMalCharacterRoster,
  matchShikimoriCharacters,
  parseMalCharacterRoster,
  parseMalMangaSearchResults,
  parseShikimoriCharacters,
  pickMalMangaSearchResult,
  shikimoriRelationsMatchSeries,
} from "../src/lib/alt-sources";
import { SOURCE_CHAPTER_CAPABLE, SOURCE_LICENSES } from "../src/lib/provenance";

const MAL_SEARCH_HTML = `
<table>
  <tr><td>
    <a class="hoverinfo_trigger" href="https://myanimelist.net/manga/33389/Shaman_King_Zero">
      <img src="https://cdn.myanimelist.net/r/50x70/images/manga/1/1.jpg" />
    </a>
    <a class="hoverinfo_trigger fw-b" href="https://myanimelist.net/manga/33389/Shaman_King_Zero">
      <strong>Shaman King Zero</strong>
    </a>
  </td></tr>
  <tr><td>
    <a class="hoverinfo_trigger" href="https://myanimelist.net/manga/50/Shaman_King">
      <img src="https://cdn.myanimelist.net/r/50x70/images/manga/2/2.jpg" />
    </a>
    <a class="hoverinfo_trigger fw-b" href="https://myanimelist.net/manga/50/Shaman_King">
      <strong>Shaman King</strong>
    </a>
  </td></tr>
  <tr><td>
    <a class="hoverinfo_trigger fw-b" href="https://myanimelist.net/manga/123/The_Divine_Twilight_s_Return">
      <strong>The Divine Twilight&#039;s Return (Manhwa)</strong>
    </a>
  </td></tr>
</table>`;

const malCharacterTable = (opts: {
  id: number;
  name: string;
  imgAttr?: string;
  imgUrl?: string;
}) => `
<table border="0" cellpadding="0" cellspacing="0" width="100%" class="js-manga-character-table">
  <tr>
    <td valign="top" width="27" class="ac borderClass">
      <div class="picSurround">
        <a href="https://myanimelist.net/character/${opts.id}/Char" class="fw-n">
          <img alt="${opts.name}" width="42" height="62"
            ${opts.imgAttr ?? "data-src"}="${opts.imgUrl ?? "https://cdn.myanimelist.net/r/42x62/images/characters/4/60123.jpg?s=abc"}"
            class="lazyload" />
        </a>
      </div>
    </td>
    <td valign="top" class="borderClass">
      <div class="spaceit_pad">
        <a href="https://myanimelist.net/character/${opts.id}/Char"><h3 class="h3_character_name">${opts.name}</h3></a>
      </div>
    </td>
  </tr>
</table>`;

const MAL_CHARS_HTML = [
  malCharacterTable({ id: 167, name: "Asakura, You" }),
  malCharacterTable({
    id: 169,
    name: "Amidamaru",
    imgUrl: "https://cdn.myanimelist.net/r/42x62/images/characters/3/60102.jpg?s=xyz",
  }),
  malCharacterTable({
    id: 500,
    name: "No Portrait",
    imgUrl: "https://cdn.myanimelist.net/images/questionmark_23.gif",
  }),
  malCharacterTable({ id: 501, name: "Unknown" }),
  malCharacterTable({ id: 502, name: "Asakura, You" }),
].join("\n");

test("MAL search parser reads result titles and picker matches exact/strong titles only", () => {
  const results = parseMalMangaSearchResults(MAL_SEARCH_HTML);
  assert.deepEqual(
    results.map((r) => [r.id, r.slug, r.title]),
    [
      ["33389", "Shaman_King_Zero", "Shaman King Zero"],
      ["50", "Shaman_King", "Shaman King"],
      ["123", "The_Divine_Twilight_s_Return", "The Divine Twilight's Return (Manhwa)"],
    ],
  );
  assert.equal(pickMalMangaSearchResult(results, ["Shaman King"])?.id, "50");
  assert.equal(
    pickMalMangaSearchResult(results, ["The Divine Twilight's Return"])?.id,
    "123",
  );
  assert.equal(pickMalMangaSearchResult(results, ["Totally Different"]), null);
  assert.equal(pickMalMangaSearchResult([], ["Shaman King"]), null);
});

test("MAL character parser flips comma names, normalizes full image URLs, skips junk", () => {
  const parsed = parseMalCharacterRoster(MAL_CHARS_HTML);
  assert.equal(parsed.length, 2);
  assert.deepEqual(parsed[0], {
    name: "You Asakura",
    aliases: ["Asakura, You"],
    imageUrl: "https://cdn.myanimelist.net/images/characters/4/60123.jpg",
    externalId: "167",
  });
  assert.deepEqual(parsed[1], {
    name: "Amidamaru",
    aliases: [],
    imageUrl: "https://cdn.myanimelist.net/images/characters/3/60102.jpg",
    externalId: "169",
  });
  assert.equal(parseMalCharacterRoster(MAL_CHARS_HTML, 1).length, 1);
  assert.deepEqual(parseMalCharacterRoster("no tables here"), []);
});

test("Shikimori parser keeps usable portraits and drops placeholders/junk", () => {
  const parsed = parseShikimoriCharacters([
    {
      id: 167,
      name: "You Asakura",
      russian: "Йо Асакура",
      image: { original: "/system/characters/original/167.jpg?1711400593" },
    },
    {
      id: 305553,
      name: "Chief Kim",
      russian: "",
      image: { original: "/assets/globals/missing_original.jpg" },
    },
    { id: 172, name: "Hao Asakura", image: { original: "/system/characters/original/172.jpg" } },
    { id: 999, name: "  ", image: { original: "/system/characters/original/999.jpg" } },
    "junk",
    null,
  ]);
  assert.equal(parsed.length, 2);
  assert.deepEqual(parsed[0], {
    id: "167",
    name: "You Asakura",
    russian: "Йо Асакура",
    imageUrl: "https://shikimori.io/system/characters/original/167.jpg?1711400593",
  });
  assert.deepEqual(parseShikimoriCharacters({ data: [] }), []);
  assert.deepEqual(parseShikimoriCharacters(null), []);
});

test("Shikimori matcher uses exact-tier token-set resolution and rejects fuzzy guesses", () => {
  const candidates = parseShikimoriCharacters([
    { id: 225097, name: "Youngwoo Shin", russian: "Ёну Син", image: { original: "/system/a.jpg" } },
    { id: 167, name: "You Asakura", russian: "Йо Асакура", image: { original: "/system/b.jpg" } },
  ]);
  assert.deepEqual(
    matchShikimoriCharacters(candidates, ["Shin Youngwoo"]).map((c) => c.id),
    ["225097"],
  );
  assert.deepEqual(
    matchShikimoriCharacters(candidates, ["You Asakura"]).map((c) => c.id),
    ["167"],
  );
  assert.deepEqual(matchShikimoriCharacters(candidates, ["Yuo Asakura"]), []);
});

test("Shikimori series relation guard requires a matching relation", () => {
  assert.equal(
    shikimoriRelationsMatchSeries(
      [{ name: "Shaman King" }, { name: "Shaman King: Flowers" }],
      ["Shaman King"],
    ),
    true,
  );
  assert.equal(
    shikimoriRelationsMatchSeries([{ name: "Other Series" }], ["Shaman King"]),
    false,
  );
  assert.equal(shikimoriRelationsMatchSeries([], ["Shaman King"]), false);
});

test("new image sources are roster-only provenance with registered metadata", () => {
  assert.equal(ALT_SOURCE_META.mal.chapterCapable, false);
  assert.equal(ALT_SOURCE_META.shikimori.chapterCapable, false);
  assert.equal(SOURCE_CHAPTER_CAPABLE.mal, false);
  assert.equal(SOURCE_CHAPTER_CAPABLE.shikimori, false);
  assert.equal(SOURCE_LICENSES.mal, "proprietary");
  assert.equal(SOURCE_LICENSES.shikimori, "gray");
});

test("fetchMalCharacterRoster follows search -> characters pages", async () => {
  const searchHtml = `
    <a class="hoverinfo_trigger fw-b" href="https://myanimelist.net/manga/999/Shaman_Test_Series">
      <strong>Shaman Test Series</strong>
    </a>`;
  const seen: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL | Request) => {
    const u = String(url);
    seen.push(u);
    if (u.includes("/manga.php?q=")) {
      return new Response(searchHtml, { status: 200 });
    }
    if (u.endsWith("/manga/999/Shaman_Test_Series/characters")) {
      return new Response(MAL_CHARS_HTML, { status: 200 });
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  try {
    const roster = await fetchMalCharacterRoster("Shaman Test Series", [], 50);
    assert.equal(roster.length, 2);
    assert.equal(roster[0].name, "You Asakura");
    assert.equal(roster[0].imageUrl, "https://cdn.myanimelist.net/images/characters/4/60123.jpg");
    assert.ok(seen.includes("https://myanimelist.net/manga.php?q=Shaman%20Test%20Series&cat=manga"));
    assert.ok(seen.includes("https://myanimelist.net/manga/999/Shaman_Test_Series/characters"));
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("MAL host failures trip cooldown instead of retrying every character", async () => {
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls++;
    return new Response("forbidden", { status: 403 });
  }) as typeof fetch;
  try {
    assert.deepEqual(await fetchMalCharacterRoster("Blocked Series Alpha"), []);
    assert.deepEqual(await fetchMalCharacterRoster("Blocked Series Beta"), []);
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = realFetch;
  }
});
