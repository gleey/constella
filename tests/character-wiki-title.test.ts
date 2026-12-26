import assert from "node:assert/strict";
import { isPlausibleCharacterPageTitle, extractCharactersFromWikitext } from "../src/lib/fandom";

assert.equal(isPlausibleCharacterPageTitle("Aaron", "Aaron"), true);
assert.equal(isPlausibleCharacterPageTitle("Lancelot", "Lance"), true);
assert.equal(isPlausibleCharacterPageTitle("Cadis Etrama di Raizel (Character)", "Cadis Etrama di Raizel"), true);
assert.equal(isPlausibleCharacterPageTitle("Su (webtoon)", "Su"), true);
assert.equal(isPlausibleCharacterPageTitle("루시", "루시"), true);

assert.equal(isPlausibleCharacterPageTitle("Marry My Husband", "Hui-Su Lee"), false);
assert.equal(isPlausibleCharacterPageTitle("Mama (2013)", "Victoria Wood"), false);
assert.equal(isPlausibleCharacterPageTitle("So Not My Type", "Theodore"), false);
assert.equal(isPlausibleCharacterPageTitle("Manager Kim", "Credos"), false);
assert.equal(isPlausibleCharacterPageTitle("Manager Kim", "Kim Jang-Cheol (김장철)"), false);
assert.equal(isPlausibleCharacterPageTitle("Credos", "Lord Credos"), true);

const listed = extractCharactersFromWikitext(
  "== Characters ==\n=== <big>Summary</big> ===\n=== <big>Cheol Kim</big> ===\n=== Real Name ===\n"
);
assert.deepEqual(listed.map((c) => c.name), ["Cheol Kim", "Real Name"]);

console.log("character wiki title tests passed");
