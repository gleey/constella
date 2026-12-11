/**
 * PATCH  /api/admin/tickets/[id] — set status (OPEN | IN_PROGRESS | DONE)
 * DELETE /api/admin/tickets/[id] — remove ticket
 * Admin-only (proxy + requireAdmin).
 */

import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/admin-auth";

const STATUSES = ["OPEN", "IN_PROGRESS", "DONE"] as const;
type RouteContext = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, ctx: RouteContext) {
  const denied = requireAdmin(req);
  if (denied) return denied;

  const { id } = await ctx.params;
  const body = (await req.json().catch(() => null)) as { status?: unknown } | null;
  const status = typeof body?.status === "string" ? body.status.trim().toUpperCase() : "";
  if (!(STATUSES as readonly string[]).includes(status)) {
    return NextResponse.json({ error: "Invalid status" }, { status: 422 });
  }

  try {
    const ticket = await prisma.ticket.update({ where: { id }, data: { status } });
    return NextResponse.json(ticket);
  } catch {
    return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
  }
}

export async function DELETE(req: NextRequest, ctx: RouteContext) {
  const denied = requireAdmin(req);
  if (denied) return denied;

  const { id } = await ctx.params;
  try {
    await prisma.ticket.delete({ where: { id } });
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
  }
}
