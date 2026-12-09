import assert from "node:assert/strict";
import { lastAppearanceAfterDebut } from "../src/lib/character-timeline";

assert.equal(lastAppearanceAfterDebut(114, 1), null);
assert.equal(lastAppearanceAfterDebut(114, null), null);
assert.equal(lastAppearanceAfterDebut(114, 114), 114);
assert.equal(lastAppearanceAfterDebut(114, 115), 115);

console.log("character-timeline tests passed");
