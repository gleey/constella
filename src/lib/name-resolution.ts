/**
 * Name Resolution (PRD 4.C step 4).
 * Maps targetName/factionName strings to existing Character/Faction records.
 *
 * Rules:
 * - Case-insensitive match against Character.name, then Character.aliases
 * - Scoped to same mediaId
 * - If no match: add to unresolvedNames, set draft status UNRESOLVED
 * - Never auto-create characters
 */

import type { Character, Faction } from "@/generated/prisma/client";

/**
 * Helper to normalize name tokens (removes hyphens, spaces, accents).
 * e.g. "Dok-Ja Kim" -> "dokjakim", "Kim Dokja" -> "dokjakim"
 */
function canonicalize(str: string): string {
  return str
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[\s\-_'’.\u2010-\u2015]/g, "");
}

function wordTokens(str: string): Set<string> {
  // Remove hyphens, apostrophes without adding spaces to join hyphenated names
  // e.g. "Joong-Hyuk Yoo" -> "joonghyuk yoo" -> ["joonghyuk", "yoo"]
  const unhyphenated = str
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[\-'’\u2010-\u2015]/g, "");
  const tokens = unhyphenated.split(/\s+/).filter(Boolean);
  return new Set(tokens);
}

function splitWordTokens(str: string): Set<string> {
  // Hyphens as separators: "Ho-Jae Lee" -> {ho, jae, lee}. Needed so
  // token-set equality recognizes word-order variants across romanizations
  // ("Lee Ho Jae" == "Ho-Jae Lee") that the joined tokenization misses.
  const lowered = str
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  return new Set(lowered.split(/[\s\-_'’.\u2010-\u2015]+/).filter(Boolean));
}

function tokenSetsEqual(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return false;
  for (const w of a) if (!b.has(w)) return false;
  return true;
}

/** Punctuation/space-insensitive key, for identity guards over prose text. */
export function canonicalNameKey(str: string): string {
  return canonicalize(str);
}

/**
 * Hardening A1: detection-only duplicate key, deliberately SEPARATE from
 * `canonicalNameKey` (the resolver's tested key stays untouched).
 * NFD + strip diacritics/zero-width/quotes, separators -> space, lowercase.
 * Parenthetical content STAYS as tokens: dropping it conflated 363 legit
 * groups on 2026-12-13 ("Sejun Park (Web Novel)" vs "(Manhwa)",
 * "Dolph (Hippo)" vs "(Lion)"). Known misses vs a bare name
 * ("Beom Tae-ha (범태하)" vs "Tae-Ha Beom") are handled as manual pairs in
 * scripts/remove-duplicates.ts. Symbols like ♔/♛/ζ survive, so
 * Date-a-bullet♔ ≠ ♛ and the numbered 9' clones stay distinct.
 * Returns ORDERED tokens.
 */
export function duplicateKeyTokens(str: string): string[] {
  return str
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\u200B-\u200D\uFEFF\u2060]/g, "")
    .toLowerCase()
    .replace(/["\u201C\u201D\u2018\u2019\u00AB\u00BB']/g, "")
    .replace(/[\[\]()\/\\:;,.\u2010-\u2015-]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/** Sorted, de-duplicated token-set key ("Uruma/Ran" == "Ran Uruma"). */
export function duplicateKey(str: string): string {
  return [...new Set(duplicateKeyTokens(str))].sort().join(" ");
}

/**
 * Identity helpers for prose misattribution guards (enrich-all, background
 * lore sync, audit-lore-coverage). Parenthetical qualifiers drop here
 * ("Anak Zahard (Original)" ≡ "Anak Zahard") so a description opening with
 * the base name is recognised as the same person's; duplicateKey itself
 * KEEPS qualifier tokens because 363 legit adaptation groups would otherwise
 * collapse.
 */
function stripIdentityParens(str: string): string {
  return str.replace(/\([^)]*\)/g, " ");
}

export function identityTokens(str: string): string[] {
  return duplicateKeyTokens(stripIdentityParens(str));
}

export function identityKey(str: string): string {
  return duplicateKey(stripIdentityParens(str));
}

export interface DescriptionIdentityOwner {
  id: string;
  name: string;
  aliases: string[];
}

export interface IdentityEntry {
  id: string;
  source: string;
  tokens: string[];
}

function isTokenSubset(a: Set<string>, b: Set<string>): boolean {
  return a.size > 0 && [...a].every((t) => b.has(t));
}

/**
 * A candidate name/alias belongs to the SAME person as the owner when keys
 * match, one token-set contains the other ("Thomas D. Shurle" ⊇ "Thomas"),
 * or they are spelled identically. Without this, a character's own short
 * name starting a description would look like another character's lore.
 */
export function isSamePersonIdentity(
  owner: Pick<DescriptionIdentityOwner, "name" | "aliases">,
  candStr: string,
): boolean {
  const candKey = identityKey(candStr);
  const candTokens = new Set(identityTokens(candStr));
  return [owner.name, ...owner.aliases].some((s) => {
    if (s.toLowerCase() === candStr.toLowerCase()) return true;
    if (candKey && identityKey(s) === candKey) return true;
    const ownerTokens = new Set(identityTokens(s));
    return isTokenSubset(ownerTokens, candTokens) || isTokenSubset(candTokens, ownerTokens);
  });
}

/**
 * Build the per-media identity index once. Length gate applies to the
 * stripped form: "A (World is Money & Power)" otherwise passes via paren
 * content and matches the article "A…".
 */
export function buildIdentityEntries(c: DescriptionIdentityOwner): IdentityEntry[] {
  const out: IdentityEntry[] = [];
  for (const source of [c.name, ...c.aliases]) {
    const tokens = identityTokens(source);
    if (tokens.length === 0) continue;
    if (canonicalNameKey(stripIdentityParens(source)).length < 4) continue;
    out.push({ id: c.id, source, tokens });
  }
  return out;
}

/**
 * Find another character whose canonical identity opens `text` on TOKEN
 * boundaries — avoids raw string prefix false positives. Names/aliases of
 * the owner's own identity are exempt via isSamePersonIdentity.
 */
export function findForeignDescriptionOwner(
  owner: DescriptionIdentityOwner,
  text: string,
  entries: Iterable<IdentityEntry>,
): IdentityEntry | null {
  const headTokens = duplicateKeyTokens(text.slice(0, 80));
  if (headTokens.length === 0) return null;
  for (const e of entries) {
    if (e.id === owner.id) continue;
    if (e.tokens.length > headTokens.length) continue;
    if (!e.tokens.every((t, i) => headTokens[i] === t)) continue;
    if (isSamePersonIdentity(owner, e.source)) continue;
    return e;
  }
  return null;
}

/**
 * Known-distinct same-name groups that must never count as duplicates:
 * Requiem's Richard×3 / Edward×2 are proven different people; Devilman's
 * Amon/Amon (Amon) is unverified single-token (never merge 1-token names
 * that are not identical); "Titan (Attack on Avengers)" was reviewed as a
 * different entity from "Attack Titan (Attack on Avengers)".
 * Key format: `${mediaId}\0${duplicateKey}`.
 */
export const DUPLICATE_ALLOWLIST: ReadonlySet<string> = new Set([
  "668e05f2-d3fc-4303-88f1-048d0381187a\0richard",
  "668e05f2-d3fc-4303-88f1-048d0381187a\0edward",
  "9a4e6cc3-eac6-4b40-a651-5dd9f81412c8\0amon",
  "d08d2c23-fa05-4876-86ec-2b33f4fd33b6\0attack avengers on titan",
]);

export function isDuplicateAllowlisted(mediaId: string, key: string): boolean {
  return DUPLICATE_ALLOWLIST.has(`${mediaId}\0${key}`);
}

/** Hardening A2: names that are not usable identities. */
export function isPlaceholderName(name: string): boolean {
  const n = name.trim();
  return !n || /^(unknown|n\/a|none|\?+|-+)$/i.test(n) || !/[\p{L}\p{N}]/u.test(n);
}

/** Wiki meta/navigation pages roster sources return as pseudo-characters. */
const META_PAGE_NAMES: ReadonlySet<string> = new Set([
  "character list",
  "character main page",
  "character page format",
  "character collection",
  "character popularity poll",
]);

/**
 * Slot-like roster names (plan K3/K5/F2): machine-generated pseudo-characters
 * copied across unrelated media by cast ingest ("Arifureta1", "100M-Lives1",
 * "Akanesasu Shōjo-2"). Verifiably real names stay allowlisted
 * (Monster13 in Wind Breaker, BG9 in Bleach); "Deckman 5" never matches
 * these patterns (digit separated by a space) so needs no entry.
 */
const SLOT_NAME_ALLOWLIST: ReadonlySet<string> = new Set([
  "monster13",
  "bg9",
  "deckman 5",
  "android 18",
  "orbital 7",
  "ar-2",
  "kaijuu 10-gou",
]);

export function isSlotLikeName(name: string): boolean {
  const n = name.trim().toLowerCase();
  if (!n || SLOT_NAME_ALLOWLIST.has(n)) return false;
  return /[a-z][0-9]+$/.test(n) || /[a-z]-[0-9]+$/.test(n) || /^[0-9]+[a-z]/.test(n);
}

export function isMetaPageName(name: string): boolean {
  const n = name.trim().toLowerCase();
  return META_PAGE_NAMES.has(n) || /^character \d+ \(needs review\)$/.test(n);
}

export function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] =
        a[i - 1] === b[j - 1]
          ? dp[i - 1][j - 1]
          : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
    }
  }
  return dp[m][n];
}

export type NameMatchRule =
  | "exact"
  | "alias"
  | "canonical"
  | "token-set"
  | "substring"
  | "fuzzy";

export interface CharacterMatch {
  id: string;
  rule: NameMatchRule;
  score: number;
}

/** Rules strong enough to justify destructive writes (descriptions etc.). */
export const EXACT_TIER_RULES: ReadonlySet<NameMatchRule> = new Set([
  "exact",
  "alias",
  "canonical",
  "token-set",
]);

const RULE_RANK: Record<NameMatchRule, number> = {
  exact: 0,
  alias: 1,
  canonical: 2,
  "token-set": 3,
  substring: 4,
  fuzzy: 5,
};

const RULE_SCORE: Record<NameMatchRule, number> = {
  exact: 1,
  alias: 0.98,
  canonical: 0.95,
  "token-set": 0.9,
  substring: 0.7,
  fuzzy: 0.6,
};

/**
 * Token-fuzzy: EVERY token of the shorter name must match some token of the
 * longer name (exact, or Levenshtein ≤2 for long tokens / ≤1 for short).
 * Tokens < 3 chars never count. The previous "≥2 tokens matched" rule let
 * two short look-alike tokens ("lee" + "hee"≈"lee") identify the wrong row.
 */
function tokenFuzzyMatch(targetWords: Set<string>, candWords: Set<string>): boolean {
  const t = [...targetWords].filter((w) => w.length >= 3);
  const c = [...candWords].filter((w) => w.length >= 3);
  if (t.length === 0 || c.length === 0) return false;
  const [shorter, longer] = t.length <= c.length ? [t, c] : [c, t];
  return shorter.every((tw) =>
    longer.some((cw) => {
      if (cw === tw) return true;
      const maxDist = Math.max(tw.length, cw.length) >= 6 ? 2 : 1;
      return levenshteinDistance(tw, cw) <= maxDist;
    }),
  );
}

type Candidate = Pick<Character, "id" | "name" | "aliases">;

/**
 * Resolve a target name against a WHOLE roster in two passes:
 *  1. exact-tier (name/alias exact, canonical, full token-set) — returned
 *     only when exactly one character matches; multiple matches = ambiguous
 *     = null (duplicate rows must be merged, not guessed between);
 *  2. fuzzy-tier (containment, canonical/token Levenshtein) — only when
 *     pass 1 found nothing, and only when exactly one character matches.
 * Callers that write lore must reject non-exact-tier rules (plan §7.2).
 */
export function resolveCharacterMatch(
  targetName: string,
  characters: Candidate[],
): CharacterMatch | null {
  const needle = targetName.toLowerCase().trim();
  if (!needle) return null;
  const canonNeedle = canonicalize(needle);
  if (!canonNeedle) return null;
  const needleWords = wordTokens(needle);
  const needleSplitWords = splitWordTokens(needle);

  const tokenSetHit = (s: string) =>
    needleWords.size > 1 &&
    (tokenSetsEqual(needleWords, wordTokens(s)) ||
      tokenSetsEqual(needleSplitWords, splitWordTokens(s)));

  // Pass 1: exact tier over the full roster.
  const exactHits = new Map<string, NameMatchRule>();
  for (const c of characters) {
    const lowerName = c.name.toLowerCase();
    if (lowerName === needle) {
      exactHits.set(c.id, "exact");
      continue;
    }
    if (c.aliases.some((a) => a.toLowerCase() === needle)) {
      const prev = exactHits.get(c.id);
      if (!prev || RULE_RANK.alias < RULE_RANK[prev]) exactHits.set(c.id, "alias");
      continue;
    }
    if (
      canonicalize(c.name) === canonNeedle ||
      c.aliases.some((a) => canonicalize(a) === canonNeedle)
    ) {
      const prev = exactHits.get(c.id);
      if (!prev || RULE_RANK.canonical < RULE_RANK[prev]) exactHits.set(c.id, "canonical");
      continue;
    }
    if (tokenSetHit(c.name) || c.aliases.some(tokenSetHit)) {
      const prev = exactHits.get(c.id);
      if (!prev || RULE_RANK["token-set"] < RULE_RANK[prev]) exactHits.set(c.id, "token-set");
    }
  }
  if (exactHits.size === 1) {
    const [id, rule] = [...exactHits.entries()][0];
    return { id, rule, score: RULE_SCORE[rule] };
  }
  if (exactHits.size > 1) return null; // ambiguous: never guess between rows

  // Pass 2: fuzzy tier, unique candidate only.
  const fuzzyHits = new Map<string, NameMatchRule>();
  const noteFuzzy = (id: string, rule: NameMatchRule) => {
    const prev = fuzzyHits.get(id);
    if (!prev || RULE_RANK[rule] < RULE_RANK[prev]) fuzzyHits.set(id, rule);
  };
  const checkFuzzy = (id: string, s: string) => {
    const sCanon = canonicalize(s);
    if (!sCanon) return;
    if (
      (sCanon.includes(canonNeedle) || canonNeedle.includes(sCanon)) &&
      canonNeedle.length >= 4 &&
      sCanon.length >= 4
    ) {
      noteFuzzy(id, "substring");
      return;
    }
    const minLen = Math.min(sCanon.length, canonNeedle.length);
    if (
      minLen >= 6 &&
      Math.abs(sCanon.length - canonNeedle.length) <= 3 &&
      levenshteinDistance(sCanon, canonNeedle) <= 2
    ) {
      noteFuzzy(id, "fuzzy");
      return;
    }
    // Joined tokens only: split-token fuzzy would let "song" (from Song-Gu)
    // ≈ "gong" identify Du Gong — split variants are for exact token-set
    // equality (pass 1) only.
    if (tokenFuzzyMatch(needleWords, wordTokens(s))) {
      noteFuzzy(id, "fuzzy");
    }
  };
  for (const c of characters) {
    checkFuzzy(c.id, c.name);
    for (const alias of c.aliases) checkFuzzy(c.id, alias);
  }
  if (fuzzyHits.size === 1) {
    const [id, rule] = [...fuzzyHits.entries()][0];
    return { id, rule, score: RULE_SCORE[rule] };
  }
  return null;
}

/**
 * Resolve a target name to a character ID (exact-tier rules only).
 * Fuzzy/substring matches return null here so legacy callers cannot write
 * lore onto a guessed row; use resolveCharacterMatch where the rule matters.
 */
export function resolveCharacterName(
  targetName: string,
  characters: Candidate[],
): string | null {
  const m = resolveCharacterMatch(targetName, characters);
  return m && EXACT_TIER_RULES.has(m.rule) ? m.id : null;
}

/**
 * Resolve a faction name to a faction ID.
 * Returns factionId if found, null otherwise.
 */
export function resolveFactionName(
  factionName: string,
  factions: Pick<Faction, "id" | "name">[],
): string | null {
  const needle = factionName.toLowerCase().trim();
  const canonNeedle = canonicalize(needle);

  // 1. Exact match
  for (const f of factions) {
    if (f.name.toLowerCase() === needle) return f.id;
  }

  // 2. Canonicalized match
  for (const f of factions) {
    if (canonicalize(f.name) === canonNeedle) return f.id;
  }

  // 3. Containment
  for (const f of factions) {
    const fCanon = canonicalize(f.name);
    if (fCanon.includes(canonNeedle) || canonNeedle.includes(fCanon)) {
      if (canonNeedle.length >= 4 && fCanon.length >= 4) {
        return f.id;
      }
    }
  }

  return null;
}

/**
 * Run name resolution on a parsed Gemini output.
 * Returns { resolvedRelationships, resolvedFactions, unresolvedNames }.
 */
export function resolveNames(
  parsed: {
    relationships: { targetName: string; relationType: string; validFrom: number; validUntil: number | null; isSensitive: boolean }[];
    factions: { factionName: string; validFrom: number; validUntil: number | null; isSensitive: boolean }[];
  },
  characters: Pick<Character, "id" | "name" | "aliases">[],
  factions: Pick<Faction, "id" | "name">[],
) {
  const unresolvedNames: string[] = [];

  const resolvedRelationships = parsed.relationships.map((r) => {
    const targetId = resolveCharacterName(r.targetName, characters);
    if (!targetId) unresolvedNames.push(r.targetName);
    return { ...r, targetCharacterId: targetId };
  });

  const resolvedFactions = parsed.factions.map((f) => {
    const factionId = resolveFactionName(f.factionName, factions);
    if (!factionId) unresolvedNames.push(f.factionName);
    return { ...f, factionId };
  });

  return {
    resolvedRelationships,
    resolvedFactions,
    unresolvedNames: [...new Set(unresolvedNames)], // dedupe
  };
}
