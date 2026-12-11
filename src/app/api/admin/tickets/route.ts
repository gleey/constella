/**
 * GET /api/admin/tickets — list tickets, optionally filter by status.
 * Admin-only (proxy + requireAdmin).
 */

import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/admin-auth";

const STATUSES = ["OPEN", "IN_PROGRESS", "DONE"] as const;

export async function GET(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;

  const statusParam = (new URL(req.url).searchParams.get("status") || "").trim().toUpperCase();
  const where = (STATUSES as readonly string[]).includes(statusParam) ? { status: statusParam } : {};

  const tickets = await prisma.ticket.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: 200,
  });

  return NextResponse.json(tickets);
}
