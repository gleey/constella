import { NextRequest, NextResponse } from "next/server";
import { syncPopularMedia } from "@/lib/auto-sync";
import {
  startCatalogSync,
  startLoreSync,
  previewLoreSync,
  stopBackgroundSync,
  getBackgroundSyncStatus,
} from "@/lib/background-sync";
import { cacheStats } from "@/lib/api-cache";
import { requireAdmin } from "@/lib/admin-auth";

export async function GET(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;

  const status = getBackgroundSyncStatus();
  const cache = cacheStats();
  return NextResponse.json({ ...status, cache });
}

export async function POST(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;

  try {
    const body = await req.json().catch(() => ({}));
    const mode = body.mode || "catalog";
    if (mode !== "catalog" && mode !== "lore" && mode !== "instant") {
      return NextResponse.json({ error: "Invalid sync mode" }, { status: 400 });
    }

    let anilistId: number | undefined;
    if (body.anilistId !== undefined && body.anilistId !== null && body.anilistId !== "") {
      const parsed = Number(body.anilistId);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        return NextResponse.json({ error: "anilistId must be a positive integer" }, { status: 400 });
      }
      anilistId = parsed;
    }

    if (mode === "instant") {
      const results = await syncPopularMedia();
      return NextResponse.json({ success: true, mode: "instant", results });
    }

    if (mode === "lore") {
      let batch: number | undefined;
      if (body.batch !== undefined && body.batch !== null && body.batch !== "") {
        const parsed = Number(body.batch);
        if (!Number.isInteger(parsed) || parsed <= 0) {
          return NextResponse.json({ error: "batch must be a positive integer" }, { status: 400 });
        }
        batch = parsed;
      }
      let charLimit: number | undefined;
      if (body.charLimit !== undefined && body.charLimit !== null && body.charLimit !== "") {
        const parsed = Number(body.charLimit);
        if (!Number.isInteger(parsed) || parsed <= 0 || parsed > 200) {
          return NextResponse.json({ error: "charLimit must be an integer 1-200" }, { status: 400 });
        }
        charLimit = parsed;
      }
      // P4.4: read-only preview before spending tokens.
      if (body.dryRun === true) {
        const preview = await previewLoreSync(anilistId, { batch, charLimit });
        return NextResponse.json({ success: true, mode: "lore", dryRun: true, preview });
      }
      // Tier 2: AI-powered lore extraction (CONSUMES TOKENS)
      const result = startLoreSync(anilistId, { batch, charLimit });
      return NextResponse.json({
        success: true,
        mode: "lore",
        warning: "Mode ini memakan token AI (Gemini/Groq).",
        ...result,
        status: getBackgroundSyncStatus(),
      });
    }

    // Default: Tier 1 catalog sync (NO AI, cached)
    const result = startCatalogSync(anilistId);
    return NextResponse.json({
      success: true,
      mode: "catalog",
      info: "Catalog sync tanpa AI. Untuk lore extraction, gunakan mode=lore.",
      ...result,
      status: getBackgroundSyncStatus(),
    });
  } catch (error) {
    console.error("Sync API failed:", error);
    return NextResponse.json(
      { error: "Sync failed" },
      { status: 500 }
    );
  }
}

/** Stop the running catalog/lore sync after the current item finishes. */
export async function DELETE(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;

  const result = stopBackgroundSync();
  return NextResponse.json({ ...result, status: getBackgroundSyncStatus() });
}
