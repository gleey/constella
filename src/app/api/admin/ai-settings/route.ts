/**
 * GET/PUT /api/admin/ai-settings
 * Provider chain for AI parsing: order, models, enabled, encrypted keys.
 * GET never returns plaintext keys (masked only). PUT: apiKey ""/undefined
 * keeps the stored key, null clears it, non-empty sets (encrypted at rest).
 */
import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { getAiProviders, saveAiProviders, maskKey, getExtractionSettings, saveExtractionSettings, normalizeExtractionSettings, type AiProviderInput } from "@/lib/ai-config";

export async function GET(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;

  const providers = await getAiProviders();
  const extraction = await getExtractionSettings();
  return NextResponse.json({
    extraction,
    providers: providers.map((p) => ({
      key: p.key,
      label: p.label,
      kind: p.kind,
      baseUrl: p.baseUrl,
      models: p.models,
      enabled: p.enabled,
      sortOrder: p.sortOrder,
      apiKeyMasked: maskKey(p.apiKey),
      apiKeySource: p.apiKeySource,
    })),
  });
}

const SLUG = /^[a-z0-9][a-z0-9-]*$/;

export async function PUT(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;

  const body = await req.json().catch(() => null);
  if (!body || !Array.isArray(body.providers)) {
    return NextResponse.json({ error: "providers array required" }, { status: 400 });
  }

  const inputs: AiProviderInput[] = [];
  const seen = new Set<string>();
  for (const raw of body.providers as Array<Record<string, unknown>>) {
    const key = typeof raw.key === "string" ? raw.key.trim().toLowerCase() : "";
    const label = typeof raw.label === "string" ? raw.label.trim() : "";
    const kind = raw.kind === "gemini" ? "gemini" : raw.kind === "openai" ? "openai" : null;
    const baseUrl = typeof raw.baseUrl === "string" && raw.baseUrl.trim() ? raw.baseUrl.trim() : null;
    const models = Array.isArray(raw.models)
      ? raw.models.map((m) => String(m).trim()).filter(Boolean)
      : [];
    if (!SLUG.test(key) || seen.has(key)) {
      return NextResponse.json({ error: `Invalid/duplicate provider key: "${key}"` }, { status: 422 });
    }
    if (!label || !kind) {
      return NextResponse.json({ error: `Provider "${key}": label dan kind (gemini|openai) wajib` }, { status: 422 });
    }
    if (kind === "openai") {
      if (!baseUrl || !/^https:\/\//.test(baseUrl)) {
        return NextResponse.json({ error: `Provider "${key}": baseUrl https wajib untuk kind openai` }, { status: 422 });
      }
    }
    if (models.length === 0) {
      return NextResponse.json({ error: `Provider "${key}": minimal satu model` }, { status: 422 });
    }
    seen.add(key);
    inputs.push({
      key,
      label,
      kind,
      baseUrl,
      models,
      enabled: raw.enabled !== false,
      apiKey: raw.apiKey === null ? null : typeof raw.apiKey === "string" && raw.apiKey.trim() ? raw.apiKey.trim() : undefined,
      apiKeyEnv: typeof raw.apiKeyEnv === "string" && raw.apiKeyEnv.trim() ? raw.apiKeyEnv.trim() : null,
    });
  }

  // Optional extraction tuning; values are clamped to safe ranges.
  const extraction = body.extraction !== undefined
    ? normalizeExtractionSettings(body.extraction)
    : null;

  try {
    await saveAiProviders(inputs);
    if (extraction) await saveExtractionSettings(extraction);
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
  return NextResponse.json({ success: true, count: inputs.length, extraction });
}
