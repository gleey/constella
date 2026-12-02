/**
 * GET  /api/admin/drafts/[id] — single draft detail
 * PATCH /api/admin/drafts/[id] — edit parsedJson (chapter numbers, isSensitive)
 */

import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/admin-auth";
import { validateTemporalBounds, TemporalValidationError } from "@/lib/temporal";
import type { Prisma } from "@/generated/prisma/client";

type RouteContext = { params: Promise<{ id: string }> };

function validateParsedJson(raw: unknown): string | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return "parsedJson must be an object";
  }
  const obj = raw as Record<string, unknown>;
  if (!Number.isInteger(obj.introducedAtChapter) || (obj.introducedAtChapter as number) < 1) {
    return "introducedAtChapter must be an integer >= 1";
  }

  const sections = [
    { key: "descriptions", requiredTextKey: "text" },
    { key: "statuses", requiredTextKey: "status" },
    { key: "relationships", requiredTextKey: "targetName", secondTextKey: "relationType" },
    { key: "factions", requiredTextKey: "factionName" },
  ] as const;

  for (const sec of sections) {
    const arr = obj[sec.key];
    if (!Array.isArray(arr)) {
      return `${sec.key} must be an array`;
    }
    for (let i = 0; i < arr.length; i++) {
      const item = arr[i];
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        return `${sec.key}[${i}] must be an object`;
      }
      const row = item as Record<string, unknown>;
      if (typeof row[sec.requiredTextKey] !== "string" || !String(row[sec.requiredTextKey]).trim()) {
        return `${sec.key}[${i}].${sec.requiredTextKey} must be a non-empty string`;
      }
      if ("secondTextKey" in sec && (typeof row[sec.secondTextKey] !== "string" || !String(row[sec.secondTextKey]).trim())) {
        return `${sec.key}[${i}].${sec.secondTextKey} must be a non-empty string`;
      }
      try {
        validateTemporalBounds(
          row.validFrom as number,
          (row.validUntil ?? null) as number | null,
        );
      } catch (err) {
        if (err instanceof TemporalValidationError) {
          return `${sec.key}[${i}]: ${err.message}`;
        }
        return `${sec.key}[${i}] has invalid temporal bounds`;
      }
    }
  }
  return null;
}

export async function GET(req: NextRequest, ctx: RouteContext) {
  const denied = requireAdmin(req);
  if (denied) return denied;

  const { id } = await ctx.params;
  const draft = await prisma.draftIngestion.findUnique({ where: { id } });
  if (!draft) return NextResponse.json({ error: "Draft not found" }, { status: 404 });
  return NextResponse.json(draft);
}

export async function PATCH(req: NextRequest, ctx: RouteContext) {
  const denied = requireAdmin(req);
  if (denied) return denied;

  const { id } = await ctx.params;
  const draft = await prisma.draftIngestion.findUnique({ where: { id } });
  if (!draft) return NextResponse.json({ error: "Draft not found" }, { status: 404 });
  if (draft.reviewedAt) {
    return NextResponse.json({ error: "Draft already reviewed, cannot edit" }, { status: 409 });
  }

  const body = await req.json().catch(() => null);
  const parsedJson = body?.parsedJson;

  if (!parsedJson) {
    return NextResponse.json({ error: "parsedJson required" }, { status: 400 });
  }

  const validationError = validateParsedJson(parsedJson);
  if (validationError) {
    return NextResponse.json({ error: validationError }, { status: 422 });
  }

  const updated = await prisma.draftIngestion.update({
    where: { id },
    data: { parsedJson: parsedJson as Prisma.InputJsonValue },
  });

  return NextResponse.json(updated);
}
