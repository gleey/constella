import assert from "node:assert/strict";
import test from "node:test";
import { fetchAllMediaCharacters } from "../src/lib/anilist";

function edge(id: number, name: string, image = `https://img/${id}.jpg`) {
  return {
    role: "SUPPORTING",
    node: {
      id,
      name: { full: name, native: null, alternative: [], alternativeSpoiler: [] },
      image: { large: image, medium: null },
    },
  };
}

function respond(variables: { id: number; page: number }, edges: unknown[], hasNextPage: boolean) {
  return new Response(
    JSON.stringify({
      data: {
        Media: {
          title: { romaji: `Romaji ${variables.id}`, english: `English ${variables.id}`, native: null },
          synonyms: [`Syn ${variables.id}`],
          characters: {
            pageInfo: { currentPage: variables.page, lastPage: 99, hasNextPage },
            edges,
          },
        },
      },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

test("fetchAllMediaCharacters paginates until hasNextPage is false", async () => {
  const originalFetch = globalThis.fetch;
  const pages: number[] = [];
  const id = 987654321;
  globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
    const variables = JSON.parse(String(init?.body)).variables as { id: number; page: number };
    pages.push(variables.page);
    if (variables.page === 1) return respond(variables, [edge(1, "Alpha")], true);
    if (variables.page === 2) return respond(variables, [edge(2, "Beta"), edge(1, "Alpha")], true);
    return respond(variables, [edge(3, "Gamma", "https://img/default.jpg")], false);
  }) as typeof fetch;

  try {
    const roster = await fetchAllMediaCharacters(id);
    assert.deepEqual(pages, [1, 2, 3]);
    assert.equal(roster.pagesFetched, 3);
    assert.equal(roster.truncated, false);
    assert.deepEqual(roster.characters.map((c) => c.anilistId), [1, 2, 3]);
    assert.equal(roster.characters[2].imageUrl, "");
    assert.ok(roster.titleForms.includes(`English ${id}`));
    assert.ok(roster.titleForms.includes(`Syn ${id}`));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("fetchAllMediaCharacters stops at maxPages and flags truncation", async () => {
  const originalFetch = globalThis.fetch;
  const pages: number[] = [];
  const id = 987654322;
  globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
    const variables = JSON.parse(String(init?.body)).variables as { id: number; page: number };
    pages.push(variables.page);
    return respond(variables, [edge(10 + variables.page, `Char ${variables.page}`)], true);
  }) as typeof fetch;

  try {
    const roster = await fetchAllMediaCharacters(id, { maxPages: 2 });
    assert.deepEqual(pages, [1, 2]);
    assert.equal(roster.pagesFetched, 2);
    assert.equal(roster.truncated, true);
    assert.equal(roster.characters.length, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
