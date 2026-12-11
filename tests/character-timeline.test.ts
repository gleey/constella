import assert from "node:assert/strict";
import { clampChapter, lastAppearanceAfterDebut } from "../src/lib/character-timeline";

assert.equal(lastAppearanceAfterDebut(114, 1), null);
assert.equal(lastAppearanceAfterDebut(114, null), null);
assert.equal(lastAppearanceAfterDebut(114, 114), 114);
assert.equal(lastAppearanceAfterDebut(114, 115), 115);

assert.equal(clampChapter(355, 36), 36);
assert.equal(clampChapter(0, 36), 1);
assert.equal(clampChapter(-5, 36), 1);
assert.equal(clampChapter(12, 36), 12);
assert.equal(clampChapter(7, 0), 1);

console.log("character-timeline tests passed");
