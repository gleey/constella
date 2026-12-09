/**
 * GET /api/admin/console?since=<seq>&level=all|log|info|warn|error&limit=300
 * Tail of the live server console buffer (in-memory ring, last 500 lines).
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { getConsoleEntries, consoleCursor, initConsoleCapture, type ConsoleLevel } from "@/lib/console-capture";

const LEVELS = new Set(["all", "log", "info", "warn", "error"]);

export async function GET(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;
  initConsoleCapture();

  const params = new URL(req.url).searchParams;
  const level = LEVELS.has(params.get("level") ?? "") ? (params.get("level") as ConsoleLevel | "all") : "all";
  const since = Math.max(0, Number(params.get("since") ?? 0) || 0);
  const limit = Math.min(500, Math.max(1, Number(params.get("limit") ?? 300) || 300));

  return NextResponse.json({
    entries: getConsoleEntries(since, level).slice(-limit),
    cursor: consoleCursor(),
  });
}
