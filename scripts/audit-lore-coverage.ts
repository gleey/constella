/**
 * Read-only lore coverage audit (plan Fase 0).
 *
 * Prints the §1 table (media/character/wiki coverage) plus provenance and
 * duplicate-name counts, and writes graphify-out/lore-coverage.json so runs
 * before/after each phase can be compared. Wiki status comes from
 * .wiki-subdomain-cache.json when present (same basis as the plan §1 numbers):
 * a cached value containing "#" is a HUB-page target, a bare subdomain is a
 * DEDICATED wiki — the two need different extractors, so they are reported
 * separately. All queries run inside ONE transaction stamped at start, so a
 * concurrent catalog sync cannot skew a single report mid-read.
 *
 * TIMEZONE (integrity plan 3.3): `createdAt` columns are `timestamp without
 * time zone` storing UTC, while the DB session zone is Asia/Singapore — raw
 * `now() - interval` windows skew by 8h. This script only compares instants
 * via JS Date (UTC), never DB now(); keep it that way in raw SQL too
 * (`now() at time zone 'UTC'`).
 *
 * Usage: npx tsx -r dotenv/config scripts/audit-lore-coverage.ts [--since=<ISO>] [--wait-lock] [--detail]
 * --detail (master plan 1.1): include the actual misattributed rows (media,
 * owner, matched name, text head), the stub-only character list, and
 * per-media template description counts, so suspects need no manual repro.
 *
 * Hardening A3/A4: misattributions split into misattributedNew (createdAt >=
 * --since, default 24h by JS Date) vs misattributedLegacy, with same-person
 * name variants excluded; when an advisory sync lock is held the snapshot is
 * marked dirtySnapshot (diff refuses to compare it) unless --wait-lock.
 */

import fs from "node:fs";
import path from "node:path";
import { prisma } from "../src/lib/prisma";
import {
  canonicalNameKey,
  duplicateKey,
  duplicateKeyTokens,
  isDuplicateAllowlisted,
  isPlaceholderName,
  isSlotLikeName,
} from "../src/lib/name-resolution";
import { isMultiSeriesWiki } from "../src/lib/fandom";
import { META_TEXT_DESC_PATTERN, VOLUME_SYNOPSIS_DESC_PATTERN, NO_INFO_DESC_PATTERN } from "../src/lib/gemini";

const UMBRELLA_ROSTER_NAMES = [
  "Rose Dupré",
  "Baek-ri Yeon",
  "Cheryl Neus",
  "Cho Nayeon",
  "Jung Noah",
  "Lotilucia Frodium",
  "Rosaria von Valencia",
  "Shin Junseo",
  "Tiel Asterian",
  "Arcellia",
  "Yoon Suji",
];

async function advisoryLockCount(): Promise<number> {
  const rows = await prisma.$queryRawUnsafe<Array<{ n: number }>>(
    "SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory'",
  );
  return rows[0]?.n ?? 0;
}

function parseSince(): Date {
  const args = process.argv.slice(2);
  const inline = args.find((a) => a.startsWith("--since="))?.slice("--since=".length);
  const spaced = inline ? undefined : args[args.indexOf("--since") + 1];
  const raw = inline ?? spaced;
  if (raw && !raw.startsWith("--")) {
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) {
      console.error(`[audit] invalid --since: ${raw}`);
      process.exit(2);
    }
    return d;
  }
  return new Date(Date.now() - 24 * 3600 * 1000);
}

/** title (lowercased) → cached wiki value (bare subdomain, or `hub#Page`). */
function wikiCacheByTitle(): Map<string, string> {
  const map = new Map<string, string>();
  try {
    const raw = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), ".wiki-subdomain-cache.json"), "utf8"),
    ) as Record<string, unknown>;
    for (const [key, value] of Object.entries(raw)) {
      // Negative cache entries are {miss, until} objects, not wiki targets.
      if (typeof value === "string" && value) map.set(key.split("::")[0].trim().toLowerCase(), value);
    }
  } catch {
    // No cache file: wiki column relies on Media.wikiHost, everything else valid.
  }
  return map;
}

async function main() {
  const detail = process.argv.includes("--detail");
  const cacheByTitle = wikiCacheByTitle();
  const generatedAt = new Date().toISOString();
  const since = parseSince();

  // A4: refuse to produce a comparable snapshot while a sync holds its lock.
  if (process.argv.includes("--wait-lock")) {
    while ((await advisoryLockCount()) > 0) {
      console.log("[audit] advisory lock held, waiting 30s (--wait-lock)…");
      await new Promise((r) => setTimeout(r, 30_000));
    }
  }
  const advisoryLocks = await advisoryLockCount();
  const dirtySnapshot = advisoryLocks > 0;
  if (dirtySnapshot) console.warn(`[audit] WARNING: ${advisoryLocks} advisory lock(s) held — dirtySnapshot=true`);

  const report = await prisma.$transaction(
    async (tx) => {
      const [media, charsWithDesc, mediaWithChars, provenanceGroup, dupGroups] = await Promise.all([
        tx.media.findMany({ select: { id: true, title: true, type: true, wikiHost: true } }),
        tx.characterDescription.findMany({ distinct: ["characterId"], select: { characterId: true } }),
        tx.character.findMany({ distinct: ["mediaId"], select: { mediaId: true } }),
        // pre-migration / stale client: fall back to empty
        (async () => {
          try {
            return await tx.characterSourceProvenance.groupBy({
              by: ["source", "field"],
              _count: { _all: true },
            });
          } catch {
            return [];
          }
        })(),
        tx.character.groupBy({
          by: ["mediaId", "name"],
          _count: { _all: true },
          having: { id: { _count: { gt: 1 } } },
        }),
      ]);

      const [totalChars, charsNoDesc, charsDebutKnown, charsNoImage, ch1Estimate] = await Promise.all([
        tx.character.count(),
        tx.character.count({ where: { descriptions: { none: {} } } }),
        tx.character.count({ where: { debutKnown: true } }),
        tx.character.count({ where: { imageUrl: "" } }),
        // Chapter-1 placeholders: not a known debut, almost certainly the
        // create-time default rather than real lore.
        tx.character.count({ where: { introducedAtChapter: 1, debutKnown: false } }),
      ]);

      // Provenance gap: characters WITH descriptions but no description-field
      // provenance row (written before provenance existed, or a lost write).
      let withDescNoProvenance = 0;
      // Wave2 decision prereq: per-source share of described characters, so a
      // synthesis/wikipedia rise is visible instead of hiding in totals.
      // Bucket "none" = described but no description-field provenance row.
      // A character with provenance from several sources counts in each.
      let loreBySource: Record<string, number> = {};
      let loreMultiSourceChars = 0;
      const charIdsWithDesc = new Set(charsWithDesc.map((d) => d.characterId));
      try {
        const descProv = await tx.characterSourceProvenance.findMany({
          where: { field: "description" },
          select: { characterId: true, source: true },
        });
        const srcByChar = new Map<string, Set<string>>();
        for (const p of descProv) {
          const s = srcByChar.get(p.characterId) ?? new Set<string>();
          s.add(p.source);
          srcByChar.set(p.characterId, s);
        }
        withDescNoProvenance = [...charIdsWithDesc].filter((id) => !srcByChar.has(id)).length;
        const counts = new Map<string, number>();
        for (const cid of charIdsWithDesc) {
          const srcs = srcByChar.get(cid);
          if (!srcs || srcs.size === 0) {
            counts.set("none", (counts.get("none") ?? 0) + 1);
          } else {
            if (srcs.size > 1) loreMultiSourceChars++;
            for (const s of srcs) counts.set(s, (counts.get(s) ?? 0) + 1);
          }
        }
        loreBySource = Object.fromEntries([...counts.entries()].sort((a, b) => b[1] - a[1]));
      } catch {
        withDescNoProvenance = -1; // unknown (stale client)
      }

      const mediaIdsWithChars = new Set(mediaWithChars.map((c) => c.mediaId));
      const mediaIdsWithLore = new Set<string>();
      if (charIdsWithDesc.size > 0) {
        const loreChars = await tx.character.findMany({
          where: { id: { in: [...charIdsWithDesc] } },
          select: { mediaId: true },
        });
        for (const c of loreChars) mediaIdsWithLore.add(c.mediaId);
      }

      const wikiKind = (m: { title: string; wikiHost: string | null }): "dedicated" | "hub" | "none" => {
        const value =
          cacheByTitle.get(m.title.toLowerCase().trim()) ??
          (m.wikiHost ? m.wikiHost.replace(/\.fandom\.com$/, "") : null);
        if (!value) return "none";
        // K1/F2: a bare multi-series host is not a dedicated wiki.
        if (isMultiSeriesWiki(value)) return "none";
        return value.includes("#") ? "hub" : "dedicated";
      };

      const cross: Record<string, { zeroChars: number; charsNoLore: number; hasLore: number }> = {};
      for (const m of media) {
        const key = `${m.type} — ${wikiKind(m)}`;
        cross[key] ??= { zeroChars: 0, charsNoLore: 0, hasLore: 0 };
        if (!mediaIdsWithChars.has(m.id)) cross[key].zeroChars++;
        else if (mediaIdsWithLore.has(m.id)) cross[key].hasLore++;
        else cross[key].charsNoLore++;
      }

      // Integrity metrics (plan 3.1): misattributed descriptions (text opens
      // with ANOTHER character's canonical identity in the same media),
      // romanization duplicate groups, dirty names, stub-only characters.
      // Heuristic signal, not a verdict: prose legitimately opening with
      // another character ("After X died, Y…") counts too.
      const [allChars, allDescs] = await Promise.all([
        tx.character.findMany({ select: { id: true, mediaId: true, name: true, aliases: true } }),
        tx.characterDescription.findMany({ select: { characterId: true, text: true, createdAt: true } }),
      ]);
      const charById = new Map(allChars.map((c) => [c.id, c]));
      // Identity tokens for misattribution ONLY: parenthetical qualifiers drop
      // ("Anak Zahard (Original)" ≡ "Anak Zahard", "Han Sooyoung (1863rd
      // Round)" ≡ "Han Sooyoung"). duplicateKey itself keeps qualifier tokens
      // (363 legit adaptation groups would otherwise collapse).
      const stripParen = (s: string) => s.replace(/\([^)]*\)/g, " ");
      const tokensOf = (s: string) => new Set(duplicateKeyTokens(stripParen(s)));
      const identityKey = (s: string) => duplicateKey(stripParen(s));
      const isSubset = (a: Set<string>, b: Set<string>) => a.size > 0 && [...a].every((t) => b.has(t));
      // A3: a candidate is the SAME PERSON as the owner when their identity
      // keys match, either token-set contains the other ("Kayden" ⊆
      // "Kayden Break"), or the candidate string is one of the owner's aliases.
      const samePerson = (owner: (typeof allChars)[number], candStr: string) => {
        const candKey = identityKey(candStr);
        const candTokens = tokensOf(candStr);
        return [owner.name, ...owner.aliases].some((s) => {
          if (s.toLowerCase() === candStr.toLowerCase()) return true;
          if (candKey && identityKey(s) === candKey) return true;
          const ownerTokens = tokensOf(s);
          return isSubset(ownerTokens, candTokens) || isSubset(candTokens, ownerTokens);
        });
      };
      const keysByMedia = new Map<string, Array<{ id: string; s: string; tokens: string[] }>>();
      for (const c of allChars) {
        const arr = keysByMedia.get(c.mediaId) ?? [];
        for (const s of [c.name, ...c.aliases]) {
          const tokens = duplicateKeyTokens(stripParen(s));
          // Length gate on the STRIPPED form: "A (World is Money & Power)"
          // otherwise passes via paren content and matches the article "A…".
          if (tokens.length && canonicalNameKey(stripParen(s)).length >= 4) arr.push({ id: c.id, s, tokens });
        }
        keysByMedia.set(c.mediaId, arr);
      }
      let misattributedNew = 0;
      let misattributedLegacy = 0;
      const mediaTitleById = new Map(media.map((m) => [m.id, m.title]));
      const misattributedRows: Array<{
        bucket: "new" | "legacy";
        mediaId: string;
        mediaTitle: string;
        owner: string;
        matchedName: string;
        textHead: string;
        createdAt: string;
      }> = [];
      const descByChar = new Map<string, string[]>();
      for (const d of allDescs) {
        const arr = descByChar.get(d.characterId) ?? [];
        arr.push(d.text);
        descByChar.set(d.characterId, arr);
        const owner = charById.get(d.characterId);
        if (!owner) continue;
        // Token-boundary prefix match: string prefix let "Leon" match a text
        // starting "Leona…", "Duri" match "During…", "Asher" match "As her…".
        const headTokens = duplicateKeyTokens(d.text.slice(0, 80));
        const hits = (keysByMedia.get(owner.mediaId) ?? []).filter(
          (k) =>
            k.id !== d.characterId &&
            k.tokens.length <= headTokens.length &&
            k.tokens.every((t, i) => headTokens[i] === t),
        );
        const hit = hits.find((h) => !samePerson(owner, h.s));
        if (!hit) continue;
        const bucket = d.createdAt >= since ? "new" : "legacy";
        if (bucket === "new") misattributedNew++;
        else misattributedLegacy++;
        if (detail) {
          misattributedRows.push({
            bucket,
            mediaId: owner.mediaId,
            mediaTitle: mediaTitleById.get(owner.mediaId) ?? "?",
            owner: owner.name,
            matchedName: hit.s,
            textHead: d.text.slice(0, 80),
            createdAt: d.createdAt.toISOString(),
          });
        }
      }
      const misattributedDescriptions = misattributedNew + misattributedLegacy;
      const countGroups = (keyFn: (c: (typeof allChars)[number]) => string, skipAllowlisted = false) => {
        const seen = new Map<string, number>();
        for (const c of allChars) {
          const inner = keyFn(c);
          if (!inner || (skipAllowlisted && isDuplicateAllowlisted(c.mediaId, inner))) continue;
          const k = `${c.mediaId}\u0000${inner}`;
          seen.set(k, (seen.get(k) ?? 0) + 1);
        }
        return [...seen.values()].filter((n) => n > 1).length;
      };
      // Legacy metric kept raw (canonicalNameKey); token-set metric is now the
      // duplicateKey count with the allowlist (Requiem etc.) excluded.
      const duplicateCanonicalGroups = countGroups((c) => canonicalNameKey(c.name));
      const duplicateTokenSetGroups = countGroups((c) => duplicateKey(c.name), true);
      const placeholderNames = allChars.filter((c) => isPlaceholderName(c.name)).length;
      const namesTrailingSpace = allChars.filter((c) => c.name !== c.name.trim()).length;
      const namesDoubleSpace = allChars.filter((c) => / {2,}/.test(c.name)).length;
      const isTemplate = (t: string) => /is a character featured in/i.test(t);
      const stubOnlyChars = [...descByChar.values()].filter((texts) => texts.every(isTemplate)).length;
      // Master plan 1.5: real coverage counts only non-template text. A
      // character holding template + real text counts as described; a
      // template-only character does not.
      const realCharIds = new Set(
        [...descByChar.entries()].filter(([, texts]) => texts.some((t) => !isTemplate(t))).map(([id]) => id),
      );
      const charactersWithRealDesc = realCharIds.size;
      const mediaIdsWithRealLore = new Set(
        [...realCharIds].map((id) => charById.get(id)?.mediaId).filter((id): id is string => Boolean(id)),
      );
      const stubOnlyList = detail
        ? [...descByChar.entries()]
            .filter(([, texts]) => texts.every(isTemplate))
            .flatMap(([id, texts]) => {
              const c = charById.get(id);
              return c
                ? [{ characterId: id, name: c.name, mediaId: c.mediaId, mediaTitle: mediaTitleById.get(c.mediaId) ?? "?", descriptions: texts.length }]
                : [];
            })
            .sort((a, b) => a.mediaTitle.localeCompare(b.mediaTitle) || a.name.localeCompare(b.name))
        : undefined;
      const templateByMedia = detail
        ? (() => {
            const counts = new Map<string, number>();
            for (const d of allDescs) {
              if (!isTemplate(d.text)) continue;
              const mid = charById.get(d.characterId)?.mediaId;
              if (mid) counts.set(mid, (counts.get(mid) ?? 0) + 1);
            }
            return [...counts.entries()]
              .map(([mediaId, n]) => ({ mediaId, mediaTitle: mediaTitleById.get(mediaId) ?? "?", templateDesc: n }))
              .sort((a, b) => b.templateDesc - a.templateDesc || a.mediaTitle.localeCompare(b.mediaTitle));
          })()
        : undefined;

      // K3 detectors (resolver-contamination plan F2/F3/F5/F7) — detail only.
      type MajorityRow = { mediaId: string; mediaTitle: string; wikiHost: string | null; synthesisChars: number; fandomChars: number };
      type SlotMediaRow = { mediaId: string; mediaTitle: string; slotChars: number; slotWithDesc: string[] };
      let majoritySynthesisByMedia: MajorityRow[] | undefined;
      let slotRoster: { chars: number; media: number; withDescChars: number; byMedia: SlotMediaRow[] } | undefined;
      let sharedHostUnrelated: Array<{ host: string; titles: string[] }> | undefined;
      let zeroGainRecurring: Array<{ mediaId: string; mediaTitle: string }> | undefined;
      let attemptedEmptyIds: number[] | undefined;
      let metaTextDesc: number | undefined;
      let volumeSynopsisDesc: number | undefined;
      let noInfoDesc: number | undefined;
      let slotRosterChars: number | undefined;
      let umbrellaRosterRows: number | undefined;
      let networkAborts: number | undefined;
      let synthesisMajorityMedia: number | undefined;
      if (detail) {
        const mediaById = new Map(media.map((m) => [m.id, m]));
        const descProvRows = await tx.characterSourceProvenance.findMany({
          where: { field: "description" },
          select: { characterId: true, source: true },
        });
        const charsBySourceMedia = new Map<string, Map<string, Set<string>>>();
        for (const p of descProvRows) {
          if (p.source !== "synthesis" && p.source !== "fandom") continue;
          const owner = charById.get(p.characterId);
          if (!owner) continue;
          const bySource = charsBySourceMedia.get(owner.mediaId) ?? new Map<string, Set<string>>();
          const set = bySource.get(p.source) ?? new Set<string>();
          set.add(p.characterId);
          bySource.set(p.source, set);
          charsBySourceMedia.set(owner.mediaId, bySource);
        }
        majoritySynthesisByMedia = [...charsBySourceMedia.entries()]
          .map(([mediaId, bySource]) => ({
            mediaId,
            mediaTitle: mediaTitleById.get(mediaId) ?? "?",
            wikiHost: mediaById.get(mediaId)?.wikiHost ?? null,
            synthesisChars: bySource.get("synthesis")?.size ?? 0,
            fandomChars: bySource.get("fandom")?.size ?? 0,
          }))
          .filter((r) => r.synthesisChars >= 5 && r.synthesisChars >= r.fandomChars)
          .sort((a, b) => b.synthesisChars - a.synthesisChars || a.mediaTitle.localeCompare(b.mediaTitle));

        const slotByMedia = new Map<string, SlotMediaRow>();
        let slotCharsTotal = 0;
        let slotWithDescTotal = 0;
        for (const c of allChars) {
          if (!isSlotLikeName(c.name)) continue;
          slotCharsTotal++;
          const row =
            slotByMedia.get(c.mediaId) ??
            ({ mediaId: c.mediaId, mediaTitle: mediaTitleById.get(c.mediaId) ?? "?", slotChars: 0, slotWithDesc: [] } as SlotMediaRow);
          row.slotChars++;
          if (descByChar.has(c.id)) {
            row.slotWithDesc.push(c.name);
            slotWithDescTotal++;
          }
          slotByMedia.set(c.mediaId, row);
        }
        slotRoster = {
          chars: slotCharsTotal,
          media: slotByMedia.size,
          withDescChars: slotWithDescTotal,
          byMedia: [...slotByMedia.values()].sort((a, b) => b.slotChars - a.slotChars || a.mediaTitle.localeCompare(b.mediaTitle)),
        };

        const stop = new Set(["the", "of", "a", "an", "and", "to", "in"]);
        const toksOf = (t: string) =>
          new Set(t.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((x) => x.length > 2 && !stop.has(x)));
        const byHost = new Map<string, string[]>();
        for (const [title, value] of cacheByTitle) {
          const bare = value.split("#")[0].replace(/\.fandom\.com$/, "").toLowerCase();
          const arr = byHost.get(bare) ?? [];
          arr.push(title);
          byHost.set(bare, arr);
        }
        // Hub wikis (webtoon/vsbattles/…) host many series by design via
        // `#Page` targets — only bare-host sharing counts as unrelated.
        const HUB_HOSTS = new Set(["webtoon", "vsbattles", "asurascans", "koreanwebtoons", "yuripedia", "imaginriders", "azumanga", "yotsubaand"]);
        sharedHostUnrelated = [...byHost.entries()]
          .filter(([host, titles]) => titles.length >= 3 && !HUB_HOSTS.has(host))
          .map(([host, titles]) => {
            let common = toksOf(titles[0]);
            for (const t of titles.slice(1)) common = new Set([...common].filter((x) => toksOf(t).has(x)));
            return { host, titles, common: common.size };
          })
          .filter((r) => r.common === 0)
          .map(({ host, titles }) => ({ host, titles: titles.sort() }))
          .sort((a, b) => b.titles.length - a.titles.length || a.host.localeCompare(b.host));

        const ZERO_GAIN_BASELINE = ["Existence", "Antidote", "The End Has Come"];
        zeroGainRecurring = media
          .filter((m) => ZERO_GAIN_BASELINE.includes(m.title) && !mediaIdsWithRealLore.has(m.id))
          .map((m) => ({ mediaId: m.id, mediaTitle: m.title }));
        try {
          const raw = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), ".enrich-attempted-empty.json"), "utf8")) as number[];
          attemptedEmptyIds = Array.isArray(raw) ? raw : [];
        } catch {
          attemptedEmptyIds = [];
        }

        // P3.1 quality/roster/network detectors.
        metaTextDesc = allDescs.filter((d) => META_TEXT_DESC_PATTERN.test(d.text)).length;
        volumeSynopsisDesc = allDescs.filter((d) => VOLUME_SYNOPSIS_DESC_PATTERN.test(d.text)).length;
        noInfoDesc = allDescs.filter((d) => NO_INFO_DESC_PATTERN.test(d.text)).length;
        slotRosterChars = slotCharsTotal;
        const umbrellaNames = new Set(UMBRELLA_ROSTER_NAMES);
        umbrellaRosterRows = allChars.filter((c) => umbrellaNames.has(c.name)).length;
        synthesisMajorityMedia = majoritySynthesisByMedia.length;
        try {
          const raw = JSON.parse(
            fs.readFileSync(path.resolve(process.cwd(), ".enrich-network-aborts.json"), "utf8"),
          ) as { aborts?: number };
          networkAborts = typeof raw.aborts === "number" ? raw.aborts : 0;
        } catch {
          networkAborts = 0;
        }
      }

      const byType = (t: string) => media.filter((m) => m.type === t);
      const byKind = (k: "dedicated" | "hub" | "none") => media.filter((m) => wikiKind(m) === k);
      return {
        generatedAt,
        dirtySnapshot,
        advisoryLocks,
        misattributedSince: since.toISOString(),
        dbCounts: { chars: totalChars, descs: allDescs.length, media: media.length },
        // Followup D1: explicit mediaId list so lore loss is provable per
        // media across runs (aggregate withLore alone hid a 121→118 drop).
        loreMediaIds: [...mediaIdsWithLore].sort(),
        media: {
          total: media.length,
          manhwa: byType("MANHWA").length,
          manga: byType("MANGA").length,
          withLore: mediaIdsWithLore.size,
          withRealLore: mediaIdsWithRealLore.size,
          charsNoLore: media.filter((m) => mediaIdsWithChars.has(m.id) && !mediaIdsWithLore.has(m.id)).length,
          zeroChars: media.filter((m) => !mediaIdsWithChars.has(m.id)).length,
          withWiki: media.filter((m) => wikiKind(m) !== "none").length,
          dedicatedWiki: byKind("dedicated").length,
          hubWiki: byKind("hub").length,
          withoutWiki: byKind("none").length,
        },
        characters: {
          total: totalChars,
          withDesc: charIdsWithDesc.size,
          charactersWithRealDesc,
          withoutDesc: charsNoDesc,
          debutKnown: charsDebutKnown,
          ch1Estimate,
          withoutImage: charsNoImage,
          withDescNoProvenance,
          // Legacy template stubs ("X is a character featured in <Series>.")
          // tracked by followup E2; 0 is the target once sole-stub chars are
          // re-extracted (they must never be deleted while stub-only).
          templateDesc: await tx.characterDescription.count({
            where: { text: { contains: "is a character featured in", mode: "insensitive" } },
          }),
        },
        cross,
        provenance: provenanceGroup
          .map((g) => ({ source: g.source, field: g.field, rows: g._count._all }))
          .sort((a, b) => b.rows - a.rows),
        loreBySource,
        loreMultiSourceChars,
        duplicateNameGroups: dupGroups.length,
        integrity: {
          misattributedDescriptions,
          misattributedNew,
          misattributedLegacy,
          duplicateCanonicalGroups,
          duplicateTokenSetGroups,
          placeholderNames,
          namesTrailingSpace,
          namesDoubleSpace,
          stubOnlyChars,
        },
        ...(detail
          ? {
              detail: {
                misattributed: misattributedRows.sort((a, b) => a.mediaTitle.localeCompare(b.mediaTitle) || a.owner.localeCompare(b.owner)),
                stubOnlyChars: stubOnlyList,
                templateDescByMedia: templateByMedia,
                majoritySynthesisByMedia,
                synthesisMajorityMedia,
                slotRoster,
                slotRosterChars,
                sharedHostUnrelated,
                zeroGainRecurring,
                attemptedEmptyIds,
                metaTextDesc,
                volumeSynopsisDesc,
                noInfoDesc,
                umbrellaRosterRows,
                networkAborts,
              },
            }
          : {}),
      };
    },
    { timeout: 120_000 },
  );

  console.log(JSON.stringify(report, null, 2));

  const outPath = path.resolve(process.cwd(), "graphify-out/lore-coverage.json");
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
  console.log(`\n[audit] wrote ${outPath}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
