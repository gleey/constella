/**
 * Fase 7 generic MediaWiki host: parseWikiTarget keeps legacy Fandom forms
 * identical, accepts full hosts, apiUrl routes dotted hosts via apiUrlForHost.
 * Run: npx tsx -r dotenv/config tests/wiki-host.test.ts
 */
import assert from "node:assert";
import { apiUrl, apiUrlForHost, isValidWikiTarget, parseWikiTarget } from "../src/lib/fandom";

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
console.log("wiki-host tests passed");
