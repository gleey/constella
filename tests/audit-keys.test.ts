/**
 * Hardening A5: lock the audit/dedupe metric definitions (duplicateKey,
 * allowlist, placeholder rule) so they cannot silently loosen again.
 * Run: npx tsx --test tests/audit-keys.test.ts
 */
import assert from "node:assert";
import test from "node:test";
import {
  duplicateKey,
  duplicateKeyTokens,
  isDuplicateAllowlisted,
  isMetaPageName,
  isPlaceholderName,
} from "../src/lib/name-resolution";

test("token order and slash separators collapse (Ran pairs)", () => {
  assert.equal(duplicateKey("Ran Uruma"), duplicateKey("Uruma/Ran"));
  assert.equal(duplicateKey("Hibi/Makoto"), duplicateKey("Makoto Hibi"));
  assert.equal(duplicateKey("Lee Ho Jae"), duplicateKey("Ho-Jae Lee"));
});

test("quoted names collapse to the bare name", () => {
  assert.equal(duplicateKey('"Eli Jang"'), duplicateKey("Eli Jang"));
  assert.equal(duplicateKey('"Ciel Phantomhive"'), duplicateKey("Ciel Phantomhive"));
  assert.equal(duplicateKey("Marquis Vincent:"), duplicateKey("Marquis Vincent"));
});

test("zero-width characters are ignored", () => {
  assert.equal(duplicateKey("Speed \u200b\u200bWeapon"), duplicateKey("Speed Weapon"));
});

test("parenthetical variants stay distinct (adaptation qualifiers)", () => {
  // Dropping "(...)" content conflated 363 legit groups (2026-12-13 probe):
  // "Sejun Park (Web Novel)" vs "(Manhwa)", "Dolph (Hippo)" vs "(Lion)".
  assert.notEqual(duplicateKey("Sejun Park (Web Novel)"), duplicateKey("Sejun Park (Manhwa)"));
  assert.notEqual(duplicateKey("Dolph (Hippo)"), duplicateKey("Dolph (Lion)"));
  assert.notEqual(duplicateKey("Beom Tae-ha (\uBC94\uD0DC\uD558)"), duplicateKey("Tae-Ha Beom"));
});

test("distinct symbols stay distinct (Date-a-bullet clones, 9' clones)", () => {
  assert.notEqual(duplicateKey("Date-a-bullet\u2654"), duplicateKey("Date-a-bullet\u265B"));
  assert.notEqual(duplicateKey("9'\u03B6"), duplicateKey("9'\u03B7"));
  assert.deepEqual(duplicateKeyTokens("Date-a-bullet\u2654"), ["date", "a", "bullet\u2654"]);
});

test("allowlist holds the Requiem same-name groups", () => {
  const requiem = "668e05f2-d3fc-4303-88f1-048d0381187a";
  assert.equal(isDuplicateAllowlisted(requiem, duplicateKey("Richard")), true);
  assert.equal(isDuplicateAllowlisted(requiem, duplicateKey("Edward")), true);
  assert.equal(isDuplicateAllowlisted("some-other-media", duplicateKey("Richard")), false);
});

test("allowlist holds Devilman Amon and Attack Titan/Titan groups", () => {
  const devilman = "9a4e6cc3-eac6-4b40-a651-5dd9f81412c8";
  const noRegrets = "d08d2c23-fa05-4876-86ec-2b33f4fd33b6";
  assert.equal(isDuplicateAllowlisted(devilman, duplicateKey("Amon (Amon)")), true);
  assert.equal(isDuplicateAllowlisted(noRegrets, duplicateKey("Titan (Attack on Avengers)")), true);
  assert.equal(isDuplicateAllowlisted(noRegrets, duplicateKey("Attack Titan (Attack on Avengers)")), true);
  assert.equal(isDuplicateAllowlisted(devilman, duplicateKey("Someone Else")), false);
});

test("meta-page filter catches wiki navigation pages, keeps real names", () => {
  for (const bad of [
    "Character List",
    "character main page",
    "Character Page Format",
    "Character Collection",
    "Character Popularity Poll",
    "Character 1 (needs review)",
    "Character 12 (needs review)",
  ]) {
    assert.equal(isMetaPageName(bad), true, JSON.stringify(bad));
  }
  for (const good of ["Amon", "Attack Titan (Attack on Avengers)", "Character Arc", "Chuck Culkin"]) {
    assert.equal(isMetaPageName(good), false, JSON.stringify(good));
  }
});

test("placeholder rule catches Unknown/?/empty/symbol-only, keeps real names", () => {
  for (const bad of ["Unknown", "unknown", "?", "???", "n/a", "None", "-", "", "  ", "!"]) {
    assert.equal(isPlaceholderName(bad), true, JSON.stringify(bad));
  }
  for (const good of ["Richard", "753\u2661", "Dr. Aris' Guards", "9'\u03B6", "?? United"]) {
    assert.equal(isPlaceholderName(good), false, JSON.stringify(good));
  }
});
