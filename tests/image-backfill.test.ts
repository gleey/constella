import assert from "node:assert/strict";
import test from "node:test";
import { isBrokenImageUrl } from "../src/lib/auto-sync";
import { isPlaceholderImageUrl } from "../src/lib/fandom";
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

test("rejects verified wiki placeholder URLs without matching real character filenames", () => {
  const placeholders = [
    "https://static.wikia.nocookie.net/overgeared/images/b/b1/Male.png/revision/latest?cb=20200413225532",
    "https://static.wikia.nocookie.net/overgeared/images/9/99/Female.png/revision/latest?cb=20200413225639",
    "https://static.wikia.nocookie.net/chainsaw-man/images/d/d5/NoPicAvailable.png/revision/latest?cb=20260106210041",
    "https://static.wikia.nocookie.net/ucp-internal-test-starter-commons/images/a/a9/Example.jpg/revision/latest?cb=20200817123015",
    "https://static.wikia.nocookie.net/bungostraydogs/images/1/1e/Profile-icon-9.png/revision/latest?cb=20171030104015",
    "https://static.wikia.nocookie.net/solo-farming-in-the-tower/images/5/58/MIBI.png/revision/latest?cb=20231203060615",
    "https://static.wikia.nocookie.net/perfect-world-novel/images/3/37/No_Photo_Available.gif/revision/latest?cb=20230309235111",
    "https://static.wikia.nocookie.net/overlordmaruyama/images/0/01/INA.jpg/revision/latest?cb=20150401065806",
    "https://static.wikia.nocookie.net/onepunchman/images/a/a2/Absent.jpg/revision/latest?cb=20260108071334",
    "https://static.wikia.nocookie.net/sanctuary/images/4/4d/Default-profile-image.jpg/revision/latest?cb=20210422050953",
    "https://static.wikia.nocookie.net/souleater/images/6/6c/Image_Not_Available.png/revision/latest?cb=20150309220628",
    "https://static.wikia.nocookie.net/overgeared/images/7/7c/Noimage.png/revision/latest?cb=20200419184123",
    "https://static.wikia.nocookie.net/illusion-hunter-from-another-world/images/7/7f/Personholder-female.jpg/revision/latest?cb=20250825154746",
    "https://static.wikia.nocookie.net/something-about-us/images/c/c9/Logo.png/revision/latest/scale-to-width-down/600?cb=20261015015124",
    "https://static.wikia.nocookie.net/astroboy/images/3/3d/Uran-originaldefault.png/revision/latest?cb=20241023182430",
    "https://static.wikia.nocookie.net/taming-master/images/6/6c/NoAvail.png/revision/latest?cb=20240101",
    "https://static.wikia.nocookie.net/world-teacher-isekaishiki-kyouiku-agent/images/5/5e/Default.png/revision/latest?cb=20210205110832",
  ];
  for (const url of placeholders) {
    assert.equal(isPlaceholderImageUrl(url), true, `expected placeholder: ${url}`);
    assert.equal(isBrokenImageUrl(url), true, `expected broken: ${url}`);
  }
  for (const raw of ["File:[[File:The Hero Returns.png", "File:{{PAGENAME}}.png", "/images/default.png"]) {
    assert.equal(isBrokenImageUrl(raw), true, `expected non-http broken: ${raw}`);
  }

  const realUrls = [
    "https://static.wikia.nocookie.net/example-wiki/images/1/11/Female_Knight.png/revision/latest?cb=20250101",
    "https://static.wikia.nocookie.net/example-wiki/images/2/22/Mina.jpg/revision/latest?cb=20250101",
    "https://static.wikia.nocookie.net/example-wiki/images/3/33/Kamina.png/revision/latest?cb=20250101",
    "https://static.wikia.nocookie.net/airgear/images/9/97/Rika_noyamano_photo_22_20101020_1093094069.png/revision/latest/scale-to-width-down/600?cb=20120107111146",
  ];
  for (const url of realUrls) {
    assert.equal(isPlaceholderImageUrl(url), false, `expected real image: ${url}`);
    assert.equal(isBrokenImageUrl(url), false, `expected usable image: ${url}`);
  }
});
