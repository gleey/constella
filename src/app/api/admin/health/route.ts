/**
 * GET /api/admin/health
 * Aggregate data-completeness metrics for the admin audit tab.
 * Cheap COUNT queries only — no character payloads.
 */

import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/admin-auth";

export async function GET(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;

  const [
    totalMedia,
    totalCharacters,
    debutUnknown,
    lastAppearanceMissing,
    mediaWithoutCharacters,
    pendingDrafts,
    invalidTimelineCount,
    invalidTimelines,
  ] = await Promise.all([
    prisma.media.count(),
    prisma.character.count(),
    prisma.character.count({ where: { debutKnown: false } }),
    prisma.character.count({ where: { lastAppearanceChapter: null } }),
    prisma.media.count({ where: { characters: { none: {} } } }),
    prisma.draftIngestion.count({ where: { status: { in: ["PENDING", "UNRESOLVED"] } } }),
    prisma.character.count({
      where: {
        lastAppearanceChapter: { lt: prisma.character.fields.introducedAtChapter },
      },
    }),
    prisma.character.findMany({
      where: {
        lastAppearanceChapter: { lt: prisma.character.fields.introducedAtChapter },
      },
      select: {
        id: true,
        name: true,
        introducedAtChapter: true,
        lastAppearanceChapter: true,
        media: { select: { title: true } },
      },
      orderBy: [{ media: { title: "asc" } }, { name: "asc" }],
      take: 20,
    }),
  ]);

  const [range] = await Promise.all([
    prisma.$queryRaw<Array<Record<string, number>>>`
      select
        (select count(*)::int from "Character" c join "Media" m on m.id = c."mediaId"
           where c."introducedAtChapter" > m."totalChapters") as "debutBeyondTotal",
        (select count(*)::int from "CharacterDescription" d join "Character" c on c.id = d."characterId"
           join "Media" m on m.id = c."mediaId" where d."validFrom" > m."totalChapters") as "descriptionsBeyondTotal",
        (select count(*)::int from "CharacterStatus" s join "Character" c on c.id = s."characterId"
           join "Media" m on m.id = c."mediaId" where s."validFrom" > m."totalChapters") as "statusesBeyondTotal",
        (select count(*)::int from "Relationship" r join "Media" m on m.id = r."mediaId"
           where r."validFrom" > m."totalChapters" or (r."validUntil" is not null and r."validUntil" < r."validFrom")) as "relationshipsInvalidRange"
    `,
  ]);

  const recentlySynced = await prisma.media.findMany({
    where: { characters: { some: {} } },
    select: { id: true, title: true, createdAt: true, _count: { select: { characters: true } } },
    orderBy: { createdAt: "desc" },
    take: 8,
  });

  return NextResponse.json({
    totalMedia,
    totalCharacters,
    debutUnknown,
    lastAppearanceMissing,
    mediaWithoutCharacters,
    pendingDrafts,
    ...range,
    invalidTimelineCount,
    invalidTimelines: invalidTimelines.map((c) => ({
      id: c.id,
      name: c.name,
      mediaTitle: c.media.title,
      introducedAtChapter: c.introducedAtChapter,
      lastAppearanceChapter: c.lastAppearanceChapter,
    })),
    debutCoverage:
      totalCharacters > 0
        ? Math.round(((totalCharacters - debutUnknown) / totalCharacters) * 1000) / 10
        : 0,
    recentlySynced: recentlySynced.map((m) => ({
      id: m.id,
      title: m.title,
      createdAt: m.createdAt,
      characters: m._count.characters,
    })),
  });
}

/** Clear contradictory lastAppearanceChapter values (< introducedAtChapter). */
export async function POST(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;

  const result = await prisma.character.updateMany({
    where: {
      lastAppearanceChapter: { lt: prisma.character.fields.introducedAtChapter },
    },
    data: { lastAppearanceChapter: null },
  });

  return NextResponse.json({ cleared: result.count });
}
