/**
 * Season/volume chapter mapping tests.
 * Some series (e.g. Tower of God) restart chapter numbers every season while
 * the catalog keeps one continuous total, so wiki labels like
 * "Vol.3 Chapter 235" must resolve to 652, not 235.
 *
 * Run: npx tsx tests/season-chapters.test.ts
 */
import assert from "node:assert/strict";
import {
  parseSeasonChapterRef,
  parseRenderedAppearance,
  parseLastAppearanceFromWikitext,
  parseDebutFromWikitext,
} from "../src/lib/fandom";

// Tower of God: S1 = 79 ch, S2 = 338 ch, S3 = 235 ch → 652 total.
const TOG = "towerofgod";
const rendered = (label: string) =>
  `<div data-source="last_appearance"><div class="pi-data-value">${label}</div></div>`;

assert.deepEqual(parseSeasonChapterRef("Vol.3 Chapter 235"), { season: 3, chapter: 235 });
assert.deepEqual(parseSeasonChapterRef("Season 2 Ep. 12"), { season: 2, chapter: 12 });
assert.equal(parseSeasonChapterRef("Chapter 12"), null);

// Season-qualified labels map to continuous numbering.
assert.equal(parseRenderedAppearance(rendered("Vol.1&#160;Chapter&#160;01"), "last", TOG), 1);
assert.equal(parseRenderedAppearance(rendered("Vol.2 Chapter 326"), "last", TOG), 79 + 326);
assert.equal(parseRenderedAppearance(rendered("Vol.3 Chapter 235"), "last", TOG), 79 + 338 + 235);
assert.equal(parseLastAppearanceFromWikitext("|last_appearance = Vol.3 Chapter 232", TOG), 649);
assert.equal(parseDebutFromWikitext("|first_appearance = Vol.2 Chapter 10", TOG), 89);

// Season-less labels and unknown wikis keep raw numbering.
assert.equal(parseRenderedAppearance(rendered("Chapter 42"), "last", TOG), 42);
assert.equal(parseRenderedAppearance(rendered("Vol.3 Chapter 235"), "last", "someotherwiki"), 235);

// Out-of-range season is left untouched rather than silently offset.
assert.equal(parseRenderedAppearance(rendered("Vol.9 Chapter 5"), "last", TOG), 5);

console.log("season-chapters: all checks passed");