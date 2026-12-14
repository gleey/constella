import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import {
  temporalFilter,
  temporalOrderBy,
  characterVisibleAt,
  factionVisibleAt,
} from "@/lib/temporal";
import { normalizeRelations, relatedMediaIds, earliestRelatedDebut } from "@/lib/media-relations";
import { isUnknownRelation } from "@/lib/relations";

/**
 * GET /api/media/[mediaId]/graph?chapter=N
 *
 * Returns the spoiler-free graph payload per PRD 4.D.
 * Layer 1: hard chapter filter (zero-leakage).
 * Layer 2: isSensitive flag passed through for UI.
 * No temporal metadata (validFrom/validUntil/introducedAtChapter) in response.
 */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ mediaId: string }> },
) {
  const { mediaId } = await params;
  const chapterParam = req.nextUrl.searchParams.get("chapter");

  if (!chapterParam || !/^\d+$/.test(chapterParam)) {
    return NextResponse.json(
      { error: "Query parameter 'chapter' (positive integer) is required." },
      { status: 400 },
    );
  }

  const chapter = Number(chapterParam);
  if (!Number.isInteger(chapter) || chapter <= 0) {
    return NextResponse.json(
      { error: "Chapter must be a positive integer." },
      { status: 400 },
    );
  }

  // Validate media exists
  const media = await prisma.media.findUnique({
    where: { id: mediaId },
    select: { id: true, totalChapters: true, relations: true },
  });

  if (!media) {
    return NextResponse.json({ error: "Media not found." }, { status: 404 });
  }

  if (chapter < 1 || chapter > media.totalChapters) {
    return NextResponse.json(
      { error: `Chapter must be between 1 and ${media.totalChapters}.` },
      { status: 400 },
    );
  }

  // ── Layer 1: Factions, Characters, statuses & all-series degree ──────
  // Statuses are read unfiltered: besides the status shown at chapter N they
  // carry the chapter a character died, which is what removes them from every
  // later chapter.
  const [factions, characters, allStatuses] = await Promise.all([
    prisma.faction.findMany({
      where: { mediaId, ...factionVisibleAt(chapter) },
      select: { id: true, name: true, colorHex: true },
    }),
    prisma.character.findMany({
      where: { mediaId, ...characterVisibleAt(chapter) },
      select: {
        id: true,
        name: true,
        aliases: true,
        imageUrl: true,
        introducedAtChapter: true,
        lastAppearanceChapter: true,
        debutKnown: true,
        isProtagonist: true,
      },
    }),
    prisma.characterStatus.findMany({
      where: { character: { mediaId } },
      orderBy: temporalOrderBy,
      select: { characterId: true, status: true, validFrom: true, validUntil: true, isSensitive: true },
    }),
  ]);

  const isDeceased = (status: string) =>
    /deceased|dead|killed|mati/i.test(status);

  /** chapter a character dies at, from its first "Deceased" status row. */
  const deathChapterByChar = new Map<string, number>();
  for (const s of allStatuses) {
    if (!isDeceased(s.status)) continue;
    const prev = deathChapterByChar.get(s.characterId);
    if (prev === undefined || s.validFrom < prev) deathChapterByChar.set(s.characterId, s.validFrom);
  }

  // A character who died at chapter D is gone from chapter D+1 onwards (and
  // returns if a later status overwrites "Deceased", e.g. resurrection).
  const visibleCharacters = characters.filter((c) => {
    const death = deathChapterByChar.get(c.id);
    if (death === undefined || chapter <= death) return true;
    return allStatuses.some(
      (s) =>
        s.characterId === c.id &&
        s.validFrom > death &&
        s.validFrom <= chapter &&
        !isDeceased(s.status) &&
        (s.validUntil === null || s.validUntil > chapter),
    );
  });

  if (visibleCharacters.length === 0) {
    return NextResponse.json(
      {
        mediaId,
        chapter,
        totalChapters: media.totalChapters,
        factions,
        nodes: [],
        edges: [],
        protagonistId: null,
      },
      {
        headers: {
          "Cache-Control": "public, max-age=30, s-maxage=60, stale-while-revalidate=300",
        },
      },
    );
  }

  const factionIds = new Set(factions.map((f) => f.id));
  const characterIds = new Set(visibleCharacters.map((c) => c.id));
  const characterIdList = [...characterIds];

  // ── Cross-series reuse + character details + edges in parallel ───────
  const mediaRelations = normalizeRelations(media.relations);
  const relatedIds = [...(await relatedMediaIds(mediaRelations)).values()];

  const [relatedChars, allDescs, allMemberships, relationships, descProvenance] = await Promise.all([
    relatedIds.length > 0
      ? prisma.character.findMany({
          where: { mediaId: { in: relatedIds } },
          select: { name: true, aliases: true, introducedAtChapter: true, debutKnown: true },
        })
      : Promise.resolve([]),
    prisma.characterDescription.findMany({
      where: {
        characterId: { in: characterIdList },
        ...temporalFilter(chapter),
      },
      orderBy: temporalOrderBy,
      select: { characterId: true, text: true, isSensitive: true },
    }),
    factionIds.size > 0
      ? prisma.factionMembership.findMany({
          where: {
            characterId: { in: characterIdList },
            factionId: { in: [...factionIds] },
            ...temporalFilter(chapter),
          },
          select: { characterId: true, factionId: true, isSensitive: true },
        })
      : Promise.resolve([]),
    prisma.relationship.findMany({
      where: {
        mediaId,
        sourceCharacterId: { in: characterIdList },
        targetCharacterId: { in: characterIdList },
        ...temporalFilter(chapter),
      },
      select: {
        id: true,
        sourceCharacterId: true,
        targetCharacterId: true,
        relationType: true,
        isSensitive: true,
      },
    }),
    // Description provenance per character (wave-2 prereq: source visible to
    // users). One entry per (character, source); joined below when several.
    prisma.characterSourceProvenance.findMany({
      where: { characterId: { in: characterIdList }, field: "description" },
      select: { characterId: true, source: true },
      orderBy: { source: "asc" },
    }),
  ]);

  // Only source-assigned protagonists qualify; degree does not establish narrative role.
  const protagonist = [...visibleCharacters]
    .filter((character) => character.isProtagonist)
    .sort((a, b) => a.introducedAtChapter - b.introducedAtChapter || a.name.localeCompare(b.name))[0] ?? null;

  // ── Descriptions: deterministic pick per character ───────────────────
  const descSourceByChar = new Map<string, string[]>();
  for (const p of descProvenance) {
    const arr = descSourceByChar.get(p.characterId) ?? [];
    if (!arr.includes(p.source)) arr.push(p.source);
    descSourceByChar.set(p.characterId, arr);
  }
  const descByChar = new Map<string, { text: string; isSensitive: boolean; source: string | null }>();
  for (const d of allDescs) {
    if (!descByChar.has(d.characterId)) {
      const srcs = descSourceByChar.get(d.characterId);
      descByChar.set(d.characterId, {
        text: d.text,
        isSensitive: d.isSensitive,
        source: srcs && srcs.length > 0 ? srcs.join(" + ") : null,
      });
    }
  }

  // ── Statuses: deterministic pick per character, active at this chapter ──
  const statusByChar = new Map<string, { status: string; isSensitive: boolean }>();
  for (const s of allStatuses) {
    if (statusByChar.has(s.characterId)) continue;
    if (s.validFrom > chapter) continue;
    if (s.validUntil !== null && s.validUntil <= chapter) continue;
    statusByChar.set(s.characterId, { status: s.status, isSensitive: s.isSensitive });
  }

  // ── Faction memberships per character ────────────────────────────────
  const membershipsByChar = new Map<string, { factionId: string; isSensitive: boolean }[]>();
  for (const m of allMemberships) {
    if (!membershipsByChar.has(m.characterId)) {
      membershipsByChar.set(m.characterId, []);
    }
    membershipsByChar.get(m.characterId)!.push({
      factionId: m.factionId,
      isSensitive: m.isSensitive,
    });
  }

  // ── Build nodes ──────────────────────────────────────────────────────
  const nodes = visibleCharacters.map((c) => {
    const factions = membershipsByChar.get(c.id) ?? [];
    const status = statusByChar.get(c.id) ?? null;
    const description = descByChar.get(c.id) ?? null;
    const cross = earliestRelatedDebut(c, relatedChars);
    return {
      id: c.id,
      name: c.name,
      imageUrl: c.imageUrl,
      debutChapter: cross ? Math.min(c.introducedAtChapter, cross.chapter) : c.introducedAtChapter,
      lastAppearanceChapter: c.lastAppearanceChapter !== null && c.lastAppearanceChapter <= chapter ? c.lastAppearanceChapter : null,
      debutKnown: c.debutKnown || (cross?.known ?? false),
      isProtagonist: c.isProtagonist,
      status,
      description,
      factions,
    };
  });

  // Dedupe: one rendered edge per unordered pair, but every stored row keeps
  // its own direction in `relationTypes`. The extractor writes both sides
  // (Tomodachi→Kiriko "Wife" and Kiriko→Tomodachi "Husband"); clients pick the
  // label/arrow for whichever endpoint is selected. Specific lore types
  // (Family, Enemy, Mentor, …) are preferred over the generic
  // Ally/Rival/Friend so the unselected primary label stays meaningful.
  const GENERIC_REL = new Set(["ally", "rival", "friend", "unknown", "mysterious", "unrevealed"]);
  const sorted = [...relationships].sort((a, b) =>
    Number(GENERIC_REL.has(a.relationType.toLowerCase())) - Number(GENERIC_REL.has(b.relationType.toLowerCase()))
  );
  const pairIndex = new Map<string, number>();
  const edges: {
    id: string;
    source: string;
    target: string;
    relationType: string;
    relationTypes: { type: string; isSensitive: boolean; source: string; target: string }[];
    isSensitive: boolean;
  }[] = [];
  for (const r of sorted) {
    if (r.sourceCharacterId === r.targetCharacterId) continue; // skip self-loops
    const a = r.sourceCharacterId < r.targetCharacterId ? r.sourceCharacterId : r.targetCharacterId;
    const b = r.sourceCharacterId < r.targetCharacterId ? r.targetCharacterId : r.sourceCharacterId;
    const key = `${a}|${b}`;
    const directed = {
      type: r.relationType,
      isSensitive: r.isSensitive,
      source: r.sourceCharacterId,
      target: r.targetCharacterId,
    };
    const existing = pairIndex.get(key);
    if (existing !== undefined) {
      const edge = edges[existing];
      // An Unknown phase must never reveal a more specific type active on the
      // same pair; when a real type is known, the placeholder is dropped.
      if (isUnknownRelation(r.relationType) && !isUnknownRelation(edge.relationType)) continue;
      const sameDirectionType = edge.relationTypes.find(
        (t) => t.type === directed.type && t.source === directed.source && t.target === directed.target,
      );
      if (sameDirectionType) {
        // Conservative merge: a sensitive phase hides the same directed label.
        sameDirectionType.isSensitive = sameDirectionType.isSensitive || directed.isSensitive;
      } else {
        edge.relationTypes.push(directed);
      }
      edge.isSensitive = edge.isSensitive || r.isSensitive;
      continue;
    }
    pairIndex.set(key, edges.length);
    edges.push({
      id: r.id,
      source: r.sourceCharacterId,
      target: r.targetCharacterId,
      relationType: r.relationType,
      relationTypes: [directed],
      isSensitive: r.isSensitive,
    });
  }

  // ── Response (no temporal metadata per 4.D / 5) ─────────────────────
  return NextResponse.json(
    {
      mediaId,
      chapter,
      totalChapters: media.totalChapters,
      factions,
      nodes,
      edges,
      protagonistId: protagonist?.id ?? null,
    },
    {
      headers: {
        "Cache-Control": "public, max-age=30, s-maxage=60, stale-while-revalidate=300",
      },
    },
  );
}
