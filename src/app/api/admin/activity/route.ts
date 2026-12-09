/**
 * GET /api/admin/activity?mode=all|catalog|lore|system&limit=100&since=ISO
 * Persistent catalog/lore sync history for the admin activity page.
 */

import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/admin-auth";

const MODES = new Set(["all", "catalog", "lore", "system"]);

export async function GET(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;

  const params = new URL(req.url).searchParams;
  const mode = MODES.has(params.get("mode") ?? "") ? (params.get("mode") as string) : "all";
  const limit = Math.min(300, Math.max(1, Number(params.get("limit") ?? 100) || 100));
  const since = params.get("since");
  const sinceDate = since ? new Date(since) : null;

  const where = {
    ...(mode === "all" ? {} : { mode }),
    ...(sinceDate && !Number.isNaN(sinceDate.getTime()) ? { createdAt: { gte: sinceDate } } : {}),
  };

  const [logs, catalogCount, loreCount] = await Promise.all([
    prisma.syncLog.findMany({ where, orderBy: { createdAt: "desc" }, take: limit }),
    prisma.syncLog.count({ where: { mode: "catalog" } }),
    prisma.syncLog.count({ where: { mode: "lore" } }),
  ]);

  return NextResponse.json({
    mode,
    logs,
    counts: { catalog: catalogCount, lore: loreCount, total: catalogCount + loreCount },
  });
}
