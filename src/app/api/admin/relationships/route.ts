import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { validateTemporalBounds, TemporalValidationError } from "@/lib/temporal";
import { requireAdmin } from "@/lib/admin-auth";

/**
 * GET /api/admin/relationships?mediaId=xxx
 * List all active relationships for a media, with source and target character names.
 */
export async function GET(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;

  const mediaId = req.nextUrl.searchParams.get("mediaId");
  if (!mediaId) {
    return NextResponse.json({ error: "mediaId is required" }, { status: 400 });
  }

  const list = await prisma.relationship.findMany({
    where: { mediaId },
    include: {
      sourceCharacter: { select: { id: true, name: true, imageUrl: true } },
      targetCharacter: { select: { id: true, name: true, imageUrl: true } },
    },
    orderBy: [{ validFrom: "asc" }, { id: "asc" }],
  });

  return NextResponse.json(list);
}

/**
 * POST /api/admin/relationships
 * Create a new relationship directly in the active table.
 */
export async function POST(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    const { mediaId, sourceCharacterId, targetCharacterId, relationType, validFrom, validUntil, isSensitive } = body;
    const trimmedType = typeof relationType === "string" ? relationType.trim() : "";

    if (!mediaId || !sourceCharacterId || !targetCharacterId || !trimmedType) {
      return NextResponse.json(
        { error: "Missing required fields: mediaId, sourceCharacterId, targetCharacterId, relationType" },
        { status: 400 },
      );
    }

    if (sourceCharacterId === targetCharacterId) {
      return NextResponse.json(
        { error: "Source and target characters must be different" },
        { status: 400 },
      );
    }

    const [matchingChars, media] = await Promise.all([
      prisma.character.findMany({
        where: {
          mediaId,
          id: { in: [sourceCharacterId, targetCharacterId] },
        },
        select: { id: true, introducedAtChapter: true },
      }),
      prisma.media.findUnique({ where: { id: mediaId }, select: { totalChapters: true } }),
    ]);
    if (!media) {
      return NextResponse.json({ error: "Media not found" }, { status: 404 });
    }
    if (matchingChars.length !== 2) {
      return NextResponse.json(
        { error: "Source and target characters must belong to the specified media" },
        { status: 400 },
      );
    }

    const debutById = new Map(matchingChars.map((c) => [c.id, c.introducedAtChapter]));
    const earliestStartEarly = Math.max(
      debutById.get(sourceCharacterId) ?? 1,
      debutById.get(targetCharacterId) ?? 1,
    );
    const parseChapter = (v: unknown): number | null => {
      if (typeof v === "number") return Number.isInteger(v) ? v : null;
      if (typeof v === "string" && /^-?\d+$/.test(v.trim())) return parseInt(v.trim(), 10);
      return null;
    };
    const fromRaw =
      validFrom === undefined || validFrom === null || validFrom === "" ? earliestStartEarly : parseChapter(validFrom);
    const untilRaw =
      validUntil === null || validUntil === undefined || validUntil === "" ? null : parseChapter(validUntil);
    if (fromRaw === null || (validUntil !== null && validUntil !== undefined && validUntil !== "" && untilRaw === null)) {
      return NextResponse.json({ error: "validFrom/validUntil must be integers" }, { status: 422 });
    }
    const from = fromRaw;
    const until = untilRaw;

    try {
      validateTemporalBounds(from, until);
    } catch (err) {
      if (err instanceof TemporalValidationError) {
        return NextResponse.json({ error: err.message }, { status: 422 });
      }
      throw err;
    }

    // A relationship nobody can see (starts after either debut boundary is
    // unreachable, or past the last chapter) is a data bug, not a spoiler.
    const earliestStart = Math.max(
      debutById.get(sourceCharacterId) ?? 1,
      debutById.get(targetCharacterId) ?? 1,
    );
    if (from < earliestStart || from > media.totalChapters || (until !== null && until > media.totalChapters)) {
      return NextResponse.json(
        {
          error: `validFrom must be between ${earliestStart} (later of the two debuts) and ${media.totalChapters}`,
        },
        { status: 422 },
      );
    }

    const created = await prisma.relationship.create({
      data: {
        mediaId,
        sourceCharacterId,
        targetCharacterId,
        relationType: trimmedType,
        validFrom: from,
        validUntil: until,
        isSensitive: !!isSensitive,
      },
      include: {
        sourceCharacter: { select: { id: true, name: true, imageUrl: true } },
        targetCharacter: { select: { id: true, name: true, imageUrl: true } },
      },
    });

    return NextResponse.json(created, { status: 201 });
  } catch (err) {
    console.error("Create relationship error:", err);
    return NextResponse.json({ error: "Failed to create relationship" }, { status: 500 });
  }
}
