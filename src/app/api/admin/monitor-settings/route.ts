/**
 * GET/PUT /api/admin/monitor-settings
 * Read-only batch monitor LLM config stored in .env.monitor (separate from
 * extraction AI providers). Primary provider plus an optional fallback
 * provider tried when the primary call fails. GET never returns plaintext
 * API keys. PUT: apiKey/fallbackApiKey omitted/"" keeps the stored key,
 * null clears it, non-empty sets it.
 */
import { NextRequest, NextResponse } from "next/server";
import { promises as fs } from "node:fs";
import path from "node:path";
import { requireAdmin } from "@/lib/admin-auth";
import { maskKey } from "@/lib/ai-config";
import { formatMonitorEnv, parseMonitorEnv, type MonitorConfig } from "@/lib/monitor-config";

function monitorEnvPath(): string {
  return process.env.MONITOR_ENV_FILE || path.join(process.cwd(), ".env.monitor");
}

async function readMonitorConfig(): Promise<MonitorConfig> {
  try {
    return parseMonitorEnv(await fs.readFile(monitorEnvPath(), "utf8"));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return {
        baseUrl: "",
        model: "",
        apiKey: "",
        fallbackBaseUrl: "",
        fallbackModel: "",
        fallbackApiKey: "",
      };
    }
    throw err;
  }
}

function publicView(config: MonitorConfig) {
  return {
    baseUrl: config.baseUrl,
    model: config.model,
    apiKeySet: Boolean(config.apiKey),
    apiKeyMasked: maskKey(config.apiKey || null),
    fallbackBaseUrl: config.fallbackBaseUrl,
    fallbackModel: config.fallbackModel,
    fallbackApiKeySet: Boolean(config.fallbackApiKey),
    fallbackApiKeyMasked: maskKey(config.fallbackApiKey || null),
  };
}

function textField(raw: unknown, existing: string): string {
  return typeof raw === "string" ? raw.trim() : existing;
}

function updatedKey(raw: unknown, existing: string): string {
  if (raw === null) return "";
  if (typeof raw === "string" && raw.trim()) return raw.trim();
  return existing;
}

export async function GET(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;
  try {
    return NextResponse.json(publicView(await readMonitorConfig()));
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }
  const raw = body as Record<string, unknown>;

  let existing: MonitorConfig;
  try {
    existing = await readMonitorConfig();
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }

  const baseUrl = textField(raw.baseUrl, existing.baseUrl);
  const model = textField(raw.model, existing.model);
  const fallbackBaseUrl = textField(raw.fallbackBaseUrl, existing.fallbackBaseUrl);
  const fallbackModel = textField(raw.fallbackModel, existing.fallbackModel);
  const apiKey = updatedKey(raw.apiKey, existing.apiKey);
  const fallbackApiKey = updatedKey(raw.fallbackApiKey, existing.fallbackApiKey);

  const fields = [baseUrl, model, apiKey, fallbackBaseUrl, fallbackModel, fallbackApiKey];
  if (fields.some((value) => /[\r\n]/.test(value))) {
    return NextResponse.json({ error: "Nilai tidak boleh mengandung baris baru" }, { status: 422 });
  }
  if (Boolean(baseUrl) !== Boolean(model)) {
    return NextResponse.json({ error: "Isi Base URL dan Model utama keduanya, atau kosongkan keduanya untuk menonaktifkan" }, { status: 422 });
  }
  if (Boolean(fallbackBaseUrl) !== Boolean(fallbackModel)) {
    return NextResponse.json({ error: "Isi Base URL dan Model fallback keduanya, atau kosongkan keduanya" }, { status: 422 });
  }
  if ((fallbackBaseUrl || fallbackModel) && !(baseUrl || model)) {
    return NextResponse.json({ error: "Provider fallback membutuhkan provider utama; kosongkan semuanya untuk menonaktifkan" }, { status: 422 });
  }
  if (baseUrl && !/^https:\/\/\S+$/.test(baseUrl)) {
    return NextResponse.json({ error: "Base URL utama harus diawali https:// tanpa spasi" }, { status: 422 });
  }
  if (fallbackBaseUrl && !/^https:\/\/\S+$/.test(fallbackBaseUrl)) {
    return NextResponse.json({ error: "Base URL fallback harus diawali https:// tanpa spasi" }, { status: 422 });
  }

  const next: MonitorConfig = {
    baseUrl,
    model,
    apiKey,
    fallbackBaseUrl,
    fallbackModel,
    fallbackApiKey,
  };
  try {
    const file = monitorEnvPath();
    await fs.mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, formatMonitorEnv(next), { mode: 0o600 });
    await fs.chmod(tmp, 0o600);
    await fs.rename(tmp, file);
    await fs.chmod(file, 0o600);
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }

  return NextResponse.json({ success: true, ...publicView(next) });
}
