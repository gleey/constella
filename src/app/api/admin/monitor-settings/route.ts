/**
 * GET/PUT /api/admin/monitor-settings
 * Read-only batch monitor LLM config stored in .env.monitor (separate from
 * extraction AI providers). GET never returns the plaintext API key.
 * PUT: apiKey omitted/"" keeps the stored key, null clears it, non-empty sets it.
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
      return { baseUrl: "", model: "", apiKey: "" };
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
  };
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

  const baseUrl = typeof raw.baseUrl === "string" ? raw.baseUrl.trim() : existing.baseUrl;
  const model = typeof raw.model === "string" ? raw.model.trim() : existing.model;
  let apiKey = existing.apiKey;
  if (raw.apiKey === null) apiKey = "";
  else if (typeof raw.apiKey === "string" && raw.apiKey.trim()) apiKey = raw.apiKey.trim();

  if (/[\r\n]/.test(baseUrl) || /[\r\n]/.test(model) || /[\r\n]/.test(apiKey)) {
    return NextResponse.json({ error: "Nilai tidak boleh mengandung baris baru" }, { status: 422 });
  }
  if (baseUrl && !/^https:\/\/\S+$/.test(baseUrl)) {
    return NextResponse.json({ error: "Base URL harus diawali https:// tanpa spasi" }, { status: 422 });
  }
  if (Boolean(baseUrl) !== Boolean(model)) {
    return NextResponse.json({ error: "Isi Base URL dan Model keduanya, atau kosongkan keduanya untuk menonaktifkan" }, { status: 422 });
  }

  const next: MonitorConfig = { baseUrl, model, apiKey };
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
