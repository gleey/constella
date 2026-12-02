/**
 * GET /api/admin/drafts — list all drafts (optionally filter by mediaId, status, q)
 */

import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/admin-auth";
import type { Prisma } from "@/generated/prisma/client";

export async function GET(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;

  const { searchParams } = new URL(req.url);
  const mediaId = (searchParams.get("mediaId") || "").trim();
  const statusParam = (searchParams.get("status") || "").trim();
  const q = (searchParams.get("q") || "").trim();

  const where: Prisma.DraftIngestionWhereInput = {};
  if (mediaId) where.mediaId = mediaId;
  if (statusParam) {
    const statuses = statusParam
      .split(",")
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    if (statuses.length === 1) {
      where.status = statuses[0];
    } else if (statuses.length > 1) {
      where.status = { in: statuses };
    }
  }
  if (q) {
    const matchingMedia = await prisma.media.findMany({
      where: { title: { contains: q, mode: "insensitive" } },
      select: { id: true },
    });
    const matchingIds = matchingMedia.map((m) => m.id);
    where.OR = [
      { characterName: { contains: q, mode: "insensitive" } },
      ...(matchingIds.length > 0 ? [{ mediaId: { in: matchingIds } }] : []),
    ];
  }

  const drafts = await prisma.draftIngestion.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: 200,
  });

  const uniqueMediaIds = Array.from(new Set(drafts.map((d) => d.mediaId)));
  const mediaRows =
    uniqueMediaIds.length > 0
      ? await prisma.media.findMany({
          where: { id: { in: uniqueMediaIds } },
          select: {
            id: true,
            title: true,
            coverImage: true,
            totalChapters: true,
            type: true,
          },
        })
      : [];
  const mediaById = new Map(mediaRows.map((m) => [m.id, m]));

  return NextResponse.json(
    drafts.map((d) => ({
      ...d,
      media: mediaById.get(d.mediaId) ?? null,
    })),
  );
}
