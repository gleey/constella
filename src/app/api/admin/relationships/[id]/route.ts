import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { validateTemporalBounds, TemporalValidationError } from "@/lib/temporal";
import { requireAdmin } from "@/lib/admin-auth";

type RouteContext = { params: Promise<{ id: string }> };

/**
 * PATCH /api/admin/relationships/[id]
 * Update an existing relationship (relationType, validFrom, validUntil, isSensitive).
 */
export async function PATCH(req: NextRequest, ctx: RouteContext) {
  const denied = requireAdmin(req);
  if (denied) return denied;

  const { id } = await ctx.params;

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    const { relationType, validFrom, validUntil, isSensitive } = body;

    const existing = await prisma.relationship.findUnique({
      where: { id },
      include: {
        sourceCharacter: { select: { introducedAtChapter: true } },
        targetCharacter: { select: { introducedAtChapter: true } },
        media: { select: { totalChapters: true } },
      },
    });
    if (!existing) {
      return NextResponse.json({ error: "Relationship not found" }, { status: 404 });
    }
    const earliestStart = Math.max(
      existing.sourceCharacter.introducedAtChapter,
      existing.targetCharacter.introducedAtChapter,
    );

    let nextRelationType = existing.relationType;
    if (relationType !== undefined) {
      const trimmed = typeof relationType === "string" ? relationType.trim() : "";
      if (!trimmed) {
        return NextResponse.json({ error: "relationType must be a non-empty string" }, { status: 400 });
      }
      nextRelationType = trimmed;
    }

    const parseChapter = (v: unknown): number | null => {
      if (typeof v === "number") return Number.isInteger(v) ? v : null;
      if (typeof v === "string" && /^-?\d+$/.test(v.trim())) return parseInt(v.trim(), 10);
      return null;
    };
    const fromParsed = validFrom !== undefined ? parseChapter(validFrom) : existing.validFrom;
    const untilParsed =
      validUntil !== undefined
        ? validUntil !== null && validUntil !== ""
          ? parseChapter(validUntil)
          : null
        : existing.validUntil;
    if (fromParsed === null || (validUntil !== undefined && validUntil !== null && validUntil !== "" && untilParsed === null)) {
      return NextResponse.json({ error: "validFrom/validUntil must be integers" }, { status: 422 });
    }
    const from = fromParsed;
    const until = untilParsed;

    try {
      validateTemporalBounds(from, until);
    } catch (err) {
      if (err instanceof TemporalValidationError) {
        return NextResponse.json({ error: err.message }, { status: 422 });
      }
      throw err;
    }

    if (from < earliestStart || from > existing.media.totalChapters || (until !== null && until > existing.media.totalChapters)) {
      return NextResponse.json(
        {
          error: `validFrom must be between ${earliestStart} (later of the two debuts) and ${existing.media.totalChapters}`,
        },
        { status: 422 },
      );
    }

    const updated = await prisma.relationship.update({
      where: { id },
      data: {
        relationType: nextRelationType,
        validFrom: from,
        validUntil: until,
        isSensitive: isSensitive !== undefined ? !!isSensitive : existing.isSensitive,
      },
    });

    return NextResponse.json(updated);
  } catch (err) {
    console.error("Update relationship error:", err);
    return NextResponse.json({ error: "Failed to update relationship" }, { status: 500 });
  }
}

/**
 * DELETE /api/admin/relationships/[id]
 * Delete a relationship.
 */
export async function DELETE(req: NextRequest, ctx: RouteContext) {
  const denied = requireAdmin(req);
  if (denied) return denied;

  const { id } = await ctx.params;

  try {
    await prisma.relationship.delete({ where: { id } });
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("Delete relationship error:", err);
    return NextResponse.json({ error: "Failed to delete relationship" }, { status: 500 });
  }
}
