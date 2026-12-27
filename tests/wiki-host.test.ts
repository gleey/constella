/**
 * Fase 7 generic MediaWiki host: parseWikiTarget keeps legacy Fandom forms
 * identical, accepts full hosts, apiUrl routes dotted hosts via apiUrlForHost.
 * Run: npx tsx -r dotenv/config tests/wiki-host.test.ts
 */
import assert from "node:assert";
import { apiUrl, apiUrlForHost, formatWikiHost, franchiseParentFor, isHubWiki, isMultiSeriesWiki, isPrefixOnlyCandidate, isValidWikiTarget, parseWikiTarget, wikiHostToTarget } from "../src/lib/fandom";

// Legacy bare subdomain unchanged.
assert.deepEqual(parseWikiTarget("solo-leveling"), { subdomain: "solo-leveling", pageTitle: undefined });
assert.equal(apiUrl("solo-leveling"), "https://solo-leveling.fandom.com/api.php");

// Hub target unchanged.
assert.deepEqual(parseWikiTarget("webtoon#PIGPEN"), { subdomain: "webtoon", pageTitle: "PIGPEN" });
assert.equal(apiUrl("webtoon#PIGPEN"), "https://webtoon.fandom.com/api.php");

// Stored wikiHost form (full .fandom.com) strips back to subdomain.
assert.deepEqual(parseWikiTarget("onepiece.fandom.com"), { subdomain: "onepiece", pageTitle: undefined });
assert.equal(apiUrl("onepiece.fandom.com"), "https://onepiece.fandom.com/api.php");
assert.deepEqual(parseWikiTarget("koreanwebtoons.fandom.com#Solo_Leveling"), {
  subdomain: "koreanwebtoons",
  pageTitle: "Solo_Leveling",
});

// Generic non-Fandom host passes through whole.
assert.deepEqual(parseWikiTarget("wiki.example.org#Naruto"), { subdomain: "wiki.example.org", pageTitle: "Naruto" });
assert.equal(apiUrl("wiki.example.org#Naruto"), "https://wiki.example.org/api.php");
assert.equal(apiUrlForHost("naruto.wiki.gg"), "https://naruto.wiki.gg/api.php");

// Validation: hosts accepted, injection shapes rejected.
assert.equal(isValidWikiTarget("solo-leveling"), true);
assert.equal(isValidWikiTarget("wiki.example.org"), true);
assert.equal(isValidWikiTarget("onepiece.fandom.com"), true);
assert.equal(isValidWikiTarget("evil.com:8080/path"), false);
assert.equal(isValidWikiTarget("a b"), false);
assert.equal(isValidWikiTarget(""), false);
assert.throws(() => apiUrl("bad_host/x"), /Invalid/);
assert.throws(() => apiUrlForHost("no-dot"), /Invalid wiki host/);

assert.equal(apiUrlForHost("en.wikipedia.org"), "https://en.wikipedia.org/w/api.php");

// Followup A2: stored wikiHost is host-first, page after `#`.
assert.equal(formatWikiHost("solo-leveling"), "solo-leveling.fandom.com");
assert.equal(formatWikiHost("koreanwebtoons#Becoming_the_Monarch"), "koreanwebtoons.fandom.com#Becoming_the_Monarch");
assert.equal(formatWikiHost("koreanwebtoons.fandom.com#Becoming_the_Monarch"), "koreanwebtoons.fandom.com#Becoming_the_Monarch");
// Legacy broken form repairs on read-back.
assert.deepEqual(parseWikiTarget("koreanwebtoons#Becoming_the_Monarch.fandom.com"), {
  subdomain: "koreanwebtoons",
  pageTitle: "Becoming_the_Monarch",
});
assert.equal(formatWikiHost("koreanwebtoons#Becoming_the_Monarch.fandom.com"), "koreanwebtoons.fandom.com#Becoming_the_Monarch");
// apiUrlForHost tolerates a stored hub fragment.
assert.equal(apiUrlForHost("koreanwebtoons.fandom.com#Becoming_the_Monarch"), "https://koreanwebtoons.fandom.com/api.php");
assert.equal(apiUrl("koreanwebtoons.fandom.com#Becoming_the_Monarch"), "https://koreanwebtoons.fandom.com/api.php");
// Generic host keeps its shape (no .fandom.com suffix appended).
assert.equal(formatWikiHost("en.wikipedia.org#Naruto"), "en.wikipedia.org#Naruto");

// K1/F2: multi-series hosts are never dedicated, in any stored form.
assert.equal(isMultiSeriesWiki("isekai"), true);
assert.equal(isMultiSeriesWiki("isekai.fandom.com"), true);
assert.equal(isMultiSeriesWiki("animax"), true);
assert.equal(isMultiSeriesWiki("otome-isekai"), true);
assert.equal(isMultiSeriesWiki("mysingingmonsters"), true);
assert.equal(isMultiSeriesWiki("jojo"), false);
assert.equal(isMultiSeriesWiki("deathnote"), false);
assert.equal(isMultiSeriesWiki("webtoon#PIGPEN"), false);

// Hub hosts: bare target is a phantom-roster source (Category:Characters
// mixes every series), only #Page is series-scoped. isHubWiki keys on the
// subdomain regardless of #Page — the bare-vs-page distinction lives in the
// caller (fetcher blocks bare targets, keeps hub#Page).
assert.equal(isHubWiki("webtoon"), true);
assert.equal(isHubWiki("webtoon.fandom.com"), true);
assert.equal(isHubWiki("webtoon#PIGPEN"), true);
assert.equal(isHubWiki("vsbattles"), true);
assert.equal(isHubWiki("asurascans"), true);
assert.equal(isHubWiki("koreanwebtoons"), true);
assert.equal(isHubWiki("koreanwebtoons.fandom.com#Solo_Leveling"), true);
assert.equal(isHubWiki("jojo"), false);
assert.equal(isHubWiki("isekai"), false);
assert.equal(isHubWiki(""), false);

// K1/F3: prefix-only guesses (first 2+ slug tokens of a longer title) flag;
// legitimate shared-franchise and single-token brands do not.
assert.equal(isPrefixOnlyCandidate("The Genius Prince's Guide to Raising a Nation Out of Debt", "the-genius"), true);
assert.equal(isPrefixOnlyCandidate("The Perfect Curse", "the-perfect"), true);
assert.equal(isPrefixOnlyCandidate("Love Me, Love Me Not", "love-me"), true);
assert.equal(isPrefixOnlyCandidate("JoJo's Bizarre Adventure Part 3: Stardust Crusaders", "jojo"), false);
assert.equal(isPrefixOnlyCandidate("Death Note", "deathnote"), false);
assert.equal(isPrefixOnlyCandidate("Tokyo Ghoul", "tokyoghoul"), false);
assert.equal(isPrefixOnlyCandidate("The Genius Prince's Guide", "the-genius-prince"), true);

// Stored wikiHost can be reused directly as a resolver target.
assert.equal(wikiHostToTarget("koreanwebtoons.fandom.com#Becoming_the_Monarch"), "koreanwebtoons#Becoming_the_Monarch");
assert.equal(wikiHostToTarget("flashlight.fandom.com"), "flashlight");
assert.equal(wikiHostToTarget("wiki.example.org#Naruto"), "wiki.example.org#Naruto");
assert.equal(wikiHostToTarget(null), "");
assert.equal(wikiHostToTarget("evil.com:8080/path"), "");

// K2: stub host → franchise parent; ordinary hosts have no parent.
assert.equal(franchiseParentFor("jojo-no-kimyou-na-bouken-ougon-no-kaze.fandom.com"), "jojo");
assert.equal(franchiseParentFor("jojo"), null);
assert.equal(franchiseParentFor("isekai"), null);

console.log("wiki-host tests passed");
