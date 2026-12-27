/**
 * Integrity plan §8: resolver regression pairs (2026-12-13 wrong-row incident:
 * first-match-wins fuzzy resolution wrote one character's lore onto another).
 * Run: npx tsx --test tests/name-resolution.test.ts
 */
import assert from "node:assert";
import test from "node:test";
import {
  resolveCharacterMatch,
  resolveCharacterName,
  EXACT_TIER_RULES,
  isSlotLikeName,
  buildIdentityEntries,
  findForeignDescriptionOwner,
} from "../src/lib/name-resolution";

const cand = (name: string, aliases: string[] = []) => ({
  id: `id-${name}`,
  name,
  aliases,
});

// Must NOT match (null) — the wrong-row pairs from the incident.
const mustNull: Array<[string, ReturnType<typeof cand>]> = [
  ["Lee Yeon Hee", cand("Ho-Jae Lee")],
  ["Park Jung Ah", cand("Jung Gi Joon")],
  ["Kim Min Hyuk", cand("Jung Gi Joon")],
  ["Yong Yong", cand("Jung Gi Joon")],
  ["No Song-Gu", cand("Du Gong")],
  ["Lee Chang Suk", cand("Lee Joon Suk")],
  ["Jubelian Eloy Floyen", cand("Legis Floyen")],
  ["Lee Hyung Jin", cand("Lee Ho Jae")],
  ["Allen", cand("Regis Adri Floyen")],
];

for (const [target, c] of mustNull) {
  test(`null: "${target}" ↛ "${c.name}"`, () => {
    assert.equal(resolveCharacterMatch(target, [c]), null);
    assert.equal(resolveCharacterName(target, [c]), null);
  });
}

// Must match (same identity).
const mustMatch: Array<[string, ReturnType<typeof cand>, string]> = [
  ["Juvelian Floyen", cand("Jubelian Eloy Floyen"), "fuzzy"],
  ["Maximilian Kasin Ashet", cand("Maximillian Ashet"), "fuzzy"],
  ["Rose Marie Arlo", cand("Rosemary Arlo"), "fuzzy"],
  ["Regis Adri Floyen", cand("Legis Floyen", ["Regis Adri Floyen"]), "alias"],
  ["Lee Ho Jae", cand("Ho-Jae Lee"), "token-set"],
  ["Im Hae Jin", cand("Hae-Jin Im"), "token-set"],
  ["Kim Dokja", cand("Dok-Ja Kim"), "token-set"], // joined tokens {kim,dokja} == {dokja,kim}
];

for (const [target, c, rule] of mustMatch) {
  test(`match: "${target}" → "${c.name}" (${rule})`, () => {
    const m = resolveCharacterMatch(target, [c]);
    assert.ok(m, `expected match for ${target}`);
    assert.equal(m.id, c.id);
    assert.equal(m.rule, rule);
    // Destructive writers accept exact-tier only (plan 1.3/7.2).
    assert.equal(resolveCharacterName(target, [c]) !== null, EXACT_TIER_RULES.has(rule as never));
  });
}

test("exact name beats a fuzzy hit on an earlier row (full-roster pass)", () => {
  const roster = [cand("Ho-Jae Lee"), cand("Lee Yeon Hee")];
  const m = resolveCharacterMatch("Lee Yeon Hee", roster);
  assert.ok(m);
  assert.equal(m.id, "id-Lee Yeon Hee");
  assert.equal(m.rule, "exact");
});

test("ambiguous exact-tier (two rows canonical-equal) → null, never guessed", () => {
  const roster = [cand("Lee Ho Jae"), cand("Ho-Jae Lee")];
  assert.equal(resolveCharacterMatch("Lee Ho Jae", roster), null);
});

test("empty/placeholder target → null", () => {
  assert.equal(resolveCharacterMatch("???", [cand("Someone")]), null);
  assert.equal(resolveCharacterMatch("   ", [cand("Someone")]), null);
});

// K5/F2: slot pseudo-characters copied across unrelated media.
test("slot-like names detected (K3/K5 patterns)", () => {
  for (const n of ["Arifureta1", "100M-Lives1", "Akanesasu Shōjo-2", "4 Billion-1", "2B"]) {
    assert.equal(isSlotLikeName(n), true, n);
  }
});

test("real names are not slot-like (allowlist + ordinary)", () => {
  for (const n of ["Monster13", "BG9", "Deckman 5", "Android 18", "Orbital 7", "AR-2", "Kaijuu 10-gou", "Kim Dokja", "Lee Yeon-Hee", "Apollo"]) {
    assert.equal(isSlotLikeName(n), false, n);
  }
});

test("findForeignDescriptionOwner strips parens (batch30 Usato bug)", () => {
  const amako = { id: "c-amako", name: "Amako", aliases: [] };
  const usato = { id: "c-usato", name: "Usato (ウサト)", aliases: [] };
  const entries = [amako, usato].flatMap(buildIdentityEntries);
  const hit = findForeignDescriptionOwner(
    amako,
    "Usato secures Rose's permission, and Amako meets the King.",
    entries,
  );
  assert.ok(hit);
  assert.equal(hit.id, usato.id);
  assert.equal(hit.source, "Usato (ウサト)");
});

test("findForeignDescriptionOwner respects token boundaries and same-person variants", () => {
  const thomasFull = { id: "c-tf", name: "Thomas D. Shurle", aliases: [] };
  const thomasShort = { id: "c-ts", name: "Thomas", aliases: [] };
  const leon = { id: "c-leon", name: "Leon", aliases: [] };
  const leona = { id: "c-leona", name: "Leona", aliases: [] };
  const letterA = { id: "c-a", name: "A (World is Money & Power)", aliases: [] };
  const entries = [thomasFull, thomasShort, leon, leona, letterA].flatMap(buildIdentityEntries);

  assert.equal(
    findForeignDescriptionOwner(thomasFull, "Thomas D. Shurle leads the guard.", entries),
    null,
  );
  assert.equal(
    findForeignDescriptionOwner(leona, "Leona walked into the room.", entries),
    null,
  );
  assert.equal(
    findForeignDescriptionOwner(leona, "A quiet morning arrived early.", entries),
    null,
  );
  const realHit = findForeignDescriptionOwner(leona, "Leon defended the gate alone.", entries);
  assert.ok(realHit);
  assert.equal(realHit.id, leon.id);
});
