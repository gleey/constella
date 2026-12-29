import assert from "node:assert/strict";
import test from "node:test";
import {
  matchCharacterImages,
  type ImageSourceCandidate,
  type MissingImageCharacter,
} from "../src/lib/image-backfill";

const missing = (id: string, name: string, aliases: string[] = []): MissingImageCharacter => ({
  id,
  name,
  aliases,
});

test("matches exact names, aliases, canonical forms and token sets", () => {
  const candidates: ImageSourceCandidate[] = [
    { name: "Yoh Asakura", imageUrl: "https://img/yoh.jpg" },
    { name: "Dok-Ja Kim", aliases: ["Kim Dokja"], imageUrl: "https://img/kdj.jpg" },
    { name: "Rutherfor", imageUrl: "https://img/rutherfor.jpg" },
  ];
  const matches = matchCharacterImages(
    [
      missing("1", "Yoh Asakura"),
      missing("2", "Kim Dokja"),
      missing("3", "Rutherfor", ["Rutherford"]),
      missing("4", "Someone Else"),
    ],
    candidates,
  );
  assert.deepEqual(
    matches.map((m) => [m.characterId, m.imageUrl, m.candidateIndex]),
    [
      ["1", "https://img/yoh.jpg", 0],
      ["2", "https://img/kdj.jpg", 1],
      ["3", "https://img/rutherfor.jpg", 2],
    ],
  );
});

test("skips candidates without usable images and preserves original indexes", () => {
  const candidates: ImageSourceCandidate[] = [
    { name: "No Image", imageUrl: "" },
    { name: "Blank Image", imageUrl: "   " },
    { name: "Has Image", imageUrl: "https://img/has.jpg" },
  ];
  const matches = matchCharacterImages(
    [missing("1", "No Image"), missing("2", "Has Image")],
    candidates,
  );
  assert.deepEqual(matches, [
    { characterId: "2", imageUrl: "https://img/has.jpg", candidateIndex: 2 },
  ]);
});

test("rejects ambiguous or fuzzy-only matches", () => {
  const candidates: ImageSourceCandidate[] = [
    { name: "Lee Ho Jae", imageUrl: "https://img/a.jpg" },
    { name: "Ho-Jae Lee", imageUrl: "https://img/b.jpg" },
    { name: "Ed Rothstaylor", imageUrl: "https://img/ed.jpg" },
  ];
  const matches = matchCharacterImages(
    [missing("1", "Lee Ho Jae"), missing("2", "Ed Rothtaylor")],
    candidates,
  );
  // "Lee Ho Jae" is exact on the first row but canonical-equal to the second,
  // so the resolver treats it as ambiguous; "Ed Rothtaylor" is fuzzy-only.
  assert.deepEqual(matches, []);
});
