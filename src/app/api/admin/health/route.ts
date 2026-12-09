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
  ] = await Promise.all([
    prisma.media.count(),
    prisma.character.count(),
    prisma.character.count({ where: { debutKnown: false } }),
    prisma.character.count({ where: { lastAppearanceChapter: null } }),
    prisma.media.count({ where: { characters: { none: {} } } }),
    prisma.draftIngestion.count({ where: { status: { in: ["PENDING", "UNRESOLVED"] } } }),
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
