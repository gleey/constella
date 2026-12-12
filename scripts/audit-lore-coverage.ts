/**
 * Read-only lore coverage audit (plan Fase 0).
 *
 * Prints the §1 table (media/character/wiki coverage) plus provenance and
 * duplicate-name counts, and writes graphify-out/lore-coverage.json so runs
 * before/after each phase can be compared. Wiki status comes from
 * .wiki-subdomain-cache.json when present (same basis as the plan §1 numbers).
 *
 * Usage: npx tsx -r dotenv/config scripts/audit-lore-coverage.ts
 */

import fs from "node:fs";
import path from "node:path";
import { prisma } from "../src/lib/prisma";

function wikiResolvedTitles(): Set<string> {
  const titles = new Set<string>();
  try {
    const raw = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), ".wiki-subdomain-cache.json"), "utf8"),
    ) as Record<string, string | null>;
    for (const [key, value] of Object.entries(raw)) {
      if (value) titles.add(key.split("::")[0].trim().toLowerCase());
    }
  } catch {
    // No cache file: wiki column reports 0, everything else still valid.
  }
  return titles;
}

async function main() {
  const wikiTitles = wikiResolvedTitles();

  const [media, charsWithDesc, mediaWithChars, provenanceGroup, dupGroups] = await Promise.all([
    prisma.media.findMany({ select: { id: true, title: true, type: true, wikiHost: true } }),
    prisma.characterDescription.findMany({ distinct: ["characterId"], select: { characterId: true } }),
    prisma.character.findMany({ distinct: ["mediaId"], select: { mediaId: true } }),
    // pre-migration / stale client: fall back to empty
    (async () => {
      try {
        return await prisma.characterSourceProvenance.groupBy({
          by: ["source", "field"],
          _count: { _all: true },
        });
      } catch {
        return [];
      }
    })(),
    prisma.character.groupBy({
      by: ["mediaId", "name"],
      _count: { _all: true },
      having: { id: { _count: { gt: 1 } } },
    }),
  ]);

  const [totalChars, charsNoDesc, charsDebutKnown, charsNoImage] = await Promise.all([
    prisma.character.count(),
    prisma.character.count({ where: { descriptions: { none: {} } } }),
    prisma.character.count({ where: { debutKnown: true } }),
    prisma.character.count({ where: { imageUrl: "" } }),
  ]);

  const mediaIdsWithChars = new Set(mediaWithChars.map((c) => c.mediaId));
  const charIdsWithDesc = new Set(charsWithDesc.map((d) => d.characterId));
  const mediaIdsWithLore = new Set<string>();
  if (charIdsWithDesc.size > 0) {
    const loreChars = await prisma.character.findMany({
      where: { id: { in: [...charIdsWithDesc] } },
      select: { mediaId: true },
    });
    for (const c of loreChars) mediaIdsWithLore.add(c.mediaId);
  }

  const hasWiki = (m: { title: string; wikiHost: string | null }) =>
    Boolean(m.wikiHost) || wikiTitles.has(m.title.toLowerCase().trim());

  const cross: Record<string, { zeroChars: number; charsNoLore: number; hasLore: number }> = {};
  for (const m of media) {
    const key = `${m.type} — ${hasWiki(m) ? "ada wiki" : "tanpa wiki"}`;
    cross[key] ??= { zeroChars: 0, charsNoLore: 0, hasLore: 0 };
    if (!mediaIdsWithChars.has(m.id)) cross[key].zeroChars++;
    else if (mediaIdsWithLore.has(m.id)) cross[key].hasLore++;
    else cross[key].charsNoLore++;
  }

  const byType = (t: string) => media.filter((m) => m.type === t);
  const report = {
    generatedAt: new Date().toISOString(),
    media: {
      total: media.length,
      manhwa: byType("MANHWA").length,
      manga: byType("MANGA").length,
      withLore: mediaIdsWithLore.size,
      charsNoLore: media.filter((m) => mediaIdsWithChars.has(m.id) && !mediaIdsWithLore.has(m.id)).length,
      zeroChars: media.filter((m) => !mediaIdsWithChars.has(m.id)).length,
      withWiki: media.filter(hasWiki).length,
      withoutWiki: media.filter((m) => !hasWiki(m)).length,
    },
    characters: {
      total: totalChars,
      withDesc: charIdsWithDesc.size,
      withoutDesc: charsNoDesc,
      debutKnown: charsDebutKnown,
      withoutImage: charsNoImage,
    },
    cross,
    provenance: provenanceGroup
      .map((g) => ({ source: g.source, field: g.field, rows: g._count._all }))
      .sort((a, b) => b.rows - a.rows),
    duplicateNameGroups: dupGroups.length,
  };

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
