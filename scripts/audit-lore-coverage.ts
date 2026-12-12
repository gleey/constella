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
 * Usage: npx tsx -r dotenv/config scripts/audit-lore-coverage.ts
 */

import fs from "node:fs";
import path from "node:path";
import { prisma } from "../src/lib/prisma";

/** title (lowercased) → cached wiki value (bare subdomain, or `hub#Page`). */
function wikiCacheByTitle(): Map<string, string> {
  const map = new Map<string, string>();
  try {
    const raw = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), ".wiki-subdomain-cache.json"), "utf8"),
    ) as Record<string, string | null>;
    for (const [key, value] of Object.entries(raw)) {
      if (value) map.set(key.split("::")[0].trim().toLowerCase(), value);
    }
  } catch {
    // No cache file: wiki column relies on Media.wikiHost, everything else valid.
  }
  return map;
}

async function main() {
  const cacheByTitle = wikiCacheByTitle();
  const generatedAt = new Date().toISOString();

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
      const charIdsWithDesc = new Set(charsWithDesc.map((d) => d.characterId));
      try {
        const descProv = await tx.characterSourceProvenance.findMany({
          where: { field: "description" },
          distinct: ["characterId"],
          select: { characterId: true },
        });
        const provIds = new Set(descProv.map((p) => p.characterId));
        withDescNoProvenance = [...charIdsWithDesc].filter((id) => !provIds.has(id)).length;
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

      const byType = (t: string) => media.filter((m) => m.type === t);
      const byKind = (k: "dedicated" | "hub" | "none") => media.filter((m) => wikiKind(m) === k);
      return {
        generatedAt,
        // Followup D1: explicit mediaId list so lore loss is provable per
        // media across runs (aggregate withLore alone hid a 121→118 drop).
        loreMediaIds: [...mediaIdsWithLore].sort(),
        media: {
          total: media.length,
          manhwa: byType("MANHWA").length,
          manga: byType("MANGA").length,
          withLore: mediaIdsWithLore.size,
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
        duplicateNameGroups: dupGroups.length,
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
