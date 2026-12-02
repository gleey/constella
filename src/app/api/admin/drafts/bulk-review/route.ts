/**
 * POST /api/admin/drafts/bulk-review
 *
 * Body: {
 *   action: "approve" | "reject" | "skip",
 *   resolveUnresolved?: boolean,  // approve only — auto-resolve (AI control)
 *   statuses?: string[],          // default ["PENDING", "UNRESOLVED"]
 *   mediaId?: string,
 *   limit?: number,               // default 100, max 500
 * }
 *
 * Mass-processes the draft queue when the admin hands full control to the AI.
 *
 *   action=approve: PENDING drafts are approved as-is. UNRESOLVED drafts are
 *     either rejected ("skip" semantics — out of the queue without polluting
 *     the graph) or auto-resolved via autoResolveDraft() and then approved
 *     when resolveUnresolved=true.
 *   action=reject / action=skip: marks every matching un-reviewed draft
 *     REJECTED (sets reviewedAt so it leaves the queue permanently).
 *
 * Sequential calls to the per-draft approve route keep every safety guard
 * (temporal validation, idempotency, atomic claim) intact.
 */

import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/admin-auth";
import { autoResolveDraft } from "@/lib/draft-bulk";
import { POST as approveDraft } from "../[id]/approve/route";
import { POST as rejectDraft } from "../[id]/reject/route";

const ALLOWED_STATUSES = ["PENDING", "UNRESOLVED", "APPROVED", "REJECTED"];

export async function POST(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;

  const body = await req.json().catch(() => ({}));
  const action: string = typeof body.action === "string" ? body.action : "approve";
  if (!["approve", "reject", "skip"].includes(action)) {
    return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  }

  const resolveUnresolved = Boolean(body.resolveUnresolved);
  const statuses: string[] = Array.isArray(body.statuses)
    ? body.statuses.filter((s: unknown): s is string => typeof s === "string" && ALLOWED_STATUSES.includes(s))
    : ["PENDING", "UNRESOLVED"];
  const mediaId: string | undefined =
    typeof body.mediaId === "string" && body.mediaId.trim() ? body.mediaId.trim() : undefined;
  const limit = Math.min(Math.max(1, Number(body.limit) || 100), 500);

  const drafts = await prisma.draftIngestion.findMany({
    where: {
      status: { in: statuses },
      reviewedAt: null,
      ...(mediaId ? { mediaId } : {}),
    },
    orderBy: { createdAt: "asc" },
    take: limit,
  });

  const summary = {
    matched: drafts.length,
    approved: 0,
    autoResolved: 0,
    rejected: 0,
    failed: [] as Array<{ id: string; characterName: string; error: string }>,
  };

  for (const draft of drafts) {
    // Reject/skip: single flip of status + reviewedAt, via the existing route.
    if (action !== "approve" || (draft.status === "UNRESOLVED" && !resolveUnresolved)) {
      const res = await rejectDraft(req, { params: Promise.resolve({ id: draft.id }) });
      if (res.ok) summary.rejected++;
      else {
        const data = await res.json().catch(() => ({}));
        summary.failed.push({
          id: draft.id,
          characterName: draft.characterName,
          error: (data as { error?: string }).error ?? `HTTP ${res.status}`,
        });
      }
      continue;
    }

    // Approve. For UNRESOLVED drafts in AI-control mode, auto-resolve first.
    if (draft.status === "UNRESOLVED" && resolveUnresolved && draft.unresolvedNames.length > 0) {
      const [characters, factions] = await Promise.all([
        prisma.character.findMany({
          where: { mediaId: draft.mediaId },
          select: { id: true, name: true, aliases: true },
        }),
        prisma.faction.findMany({ where: { mediaId: draft.mediaId }, select: { id: true, name: true } }),
      ]);
      const result = autoResolveDraft({
        parsedJson: draft.parsedJson,
        unresolvedNames: draft.unresolvedNames,
        characters,
        factions,
      });
      await prisma.draftIngestion.update({
        where: { id: draft.id },
        data: {
          parsedJson: result.parsedJson as object,
          unresolvedNames: result.unresolvedNames,
          status: "PENDING",
        },
      });
      summary.autoResolved++;
    }

    const res = await approveDraft(req, { params: Promise.resolve({ id: draft.id }) });
    if (res.ok) summary.approved++;
    else {
      const data = await res.json().catch(() => ({}));
      summary.failed.push({
        id: draft.id,
        characterName: draft.characterName,
        error: (data as { error?: string }).error ?? `HTTP ${res.status}`,
      });
    }
  }

  return NextResponse.json({ success: summary.failed.length === 0, action, resolveUnresolved, ...summary });
}
