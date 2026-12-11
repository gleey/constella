/**
 * POST /api/tickets — public support ticket from /contact.
 * Tickets land in the DB for /admin/tickets review (no email involved).
 */

import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

const TYPES = ["spoiler", "data", "series", "other"] as const;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });

  // Honeypot: bots fill the hidden "website" field; accept silently, store nothing.
  if (str(body.website)) return NextResponse.json({ ok: true }, { status: 201 });

  const type = str(body.type);
  if (!(TYPES as readonly string[]).includes(type)) {
    return NextResponse.json({ error: "Invalid ticket type" }, { status: 422 });
  }

  const message = str(body.message);
  if (!message) return NextResponse.json({ error: "Message is required" }, { status: 422 });
  if (message.length > 4000) return NextResponse.json({ error: "Message is too long (max 4000 characters)" }, { status: 422 });

  const seriesTitle = str(body.seriesTitle).slice(0, 160) || null;

  const replyEmail = str(body.replyEmail).slice(0, 160) || null;
  if (replyEmail && !EMAIL_RE.test(replyEmail)) {
    return NextResponse.json({ error: "Reply email looks invalid" }, { status: 422 });
  }

  let chapter: number | null = null;
  if (body.chapter !== undefined && body.chapter !== null && str(String(body.chapter))) {
    const n = Number(body.chapter);
    if (!Number.isInteger(n) || n < 1) {
      return NextResponse.json({ error: "Chapter must be a positive integer" }, { status: 422 });
    }
    chapter = n;
  }

  const ticket = await prisma.ticket.create({
    data: { type, seriesTitle, chapter, message, replyEmail },
    select: { id: true },
  });

  return NextResponse.json({ ok: true, id: ticket.id }, { status: 201 });
}
