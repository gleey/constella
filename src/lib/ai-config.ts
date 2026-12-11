/**
 * AI provider chain (order, models, keys) — editable from /admin/settings.
 *
 * Storage: `AiProviderConfig` rows. API keys are AES-256-GCM encrypted at rest;
 * the encryption key is derived from ADMIN_SECRET (AI_CONFIG_SECRET overrides).
 * When the table is empty — or a row has no stored key — env vars
 * (GEMINI_API_KEY, GROQ_API_KEY, OPENROUTER_API_KEY, *_MODEL) are the fallback,
 * so existing deployments keep working with zero migration of secrets.
 *
 * kinds:
 *  - "gemini": Google GenAI SDK (models are Gemini/Gemma model ids)
 *  - "openai": OpenAI-compatible POST {baseUrl}/chat/completions
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { prisma } from "@/lib/prisma";

export type AiProviderKind = "gemini" | "openai";

export interface AiProvider {
  key: string;
  label: string;
  kind: AiProviderKind;
  baseUrl: string | null;
  models: string[];
  enabled: boolean;
  sortOrder: number;
  /** Resolved plaintext key (DB decrypt, else env). Never sent to the client. */
  apiKey: string | null;
  apiKeySource: "db" | "env" | null;
}

// ---------------------------------------------------------------------------
// Encryption (AES-256-GCM, key = sha256(secret))
// ---------------------------------------------------------------------------
function encryptionKey(): Buffer | null {
  const secret =
    process.env.AI_CONFIG_SECRET || process.env.ADMIN_SECRET || process.env.ADMIN_TOKEN || "";
  if (!secret) return process.env.NODE_ENV !== "production" ? createHash("sha256").update("constella-dev").digest() : null;
  return createHash("sha256").update(secret).digest();
}

export function encryptApiKey(plain: string): string {
  const key = encryptionKey();
  if (!key) throw new Error("AI_CONFIG_SECRET/ADMIN_SECRET not configured — cannot store API keys in DB");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return `v1.${iv.toString("base64url")}.${cipher.getAuthTag().toString("base64url")}.${enc.toString("base64url")}`;
}

function decryptApiKey(stored: string): string | null {
  const key = encryptionKey();
  if (!key) return null;
  const parts = stored.split(".");
  if (parts.length !== 4 || parts[0] !== "v1") return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(parts[1], "base64url"));
    decipher.setAuthTag(Buffer.from(parts[2], "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(parts[3], "base64url")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

export function maskKey(plain: string | null): string | null {
  if (!plain) return null;
  return `••••${plain.slice(-4)}`;
}

// ---------------------------------------------------------------------------
// Env defaults (used until /admin/settings saves rows)
// ---------------------------------------------------------------------------
function splitCsv(raw: string | undefined, fallback: string): string[] {
  return (raw?.trim() ? raw : fallback)
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);
}

export function defaultProvidersFromEnv(): AiProvider[] {
  const defs: Array<[AiProvider, string | undefined]> = [
    [
      {
        key: "gemini", label: "Gemini", kind: "gemini", baseUrl: null,
        models: splitCsv(process.env.GEMINI_MODEL, "gemini-4-hydrogen,gemini-3.8-flash,gemini-3.6-flash,gemini-3.5-flash,gemini-3.5-flash-lite,gemini-flash-lite-latest,gemini-3.1-flash-lite,gemini-3-flash-preview"),
        enabled: true, sortOrder: 0, apiKey: null, apiKeySource: null,
      },
      process.env.GEMINI_API_KEY,
    ],
    [
      {
        key: "groq", label: "Groq", kind: "openai", baseUrl: "https://api.groq.com/openai/v1",
        models: splitCsv(process.env.GROQ_MODEL, "openai/gpt-oss-120b,llama-3.3-70b-versatile"),
        enabled: true, sortOrder: 1, apiKey: null, apiKeySource: null,
      },
      process.env.GROQ_API_KEY,
    ],
    [
      {
        key: "openrouter", label: "OpenRouter", kind: "openai", baseUrl: "https://openrouter.ai/api/v1",
        models: splitCsv(process.env.OPENROUTER_MODEL, "openrouter/free"),
        enabled: true, sortOrder: 2, apiKey: null, apiKeySource: null,
      },
      process.env.OPENROUTER_API_KEY,
    ],
    [
      {
        key: "gemma", label: "Gemini Gemma", kind: "gemini", baseUrl: null,
        models: splitCsv(process.env.GEMMA_MODEL, "gemini/gemma-4-31b-it,gemini/gemma-4-26b-a4b-it"),
        enabled: true, sortOrder: 3, apiKey: null, apiKeySource: null,
      },
      process.env.GEMINI_API_KEY, // Gemma rides the Gemini key, as before
    ],
  ];
  return defs.map(([p, envKey]) => ({
    ...p,
    apiKey: envKey?.trim() ? envKey.trim() : null,
    apiKeySource: envKey?.trim() ? "env" : null,
  }));
}

// ---------------------------------------------------------------------------
// DB-backed resolution (30s in-process cache)
// ---------------------------------------------------------------------------
let cache: { at: number; providers: AiProvider[] } | null = null;
const CACHE_MS = 30_000;

export function invalidateAiConfigCache(): void {
  cache = null;
}

export async function getAiProviders(): Promise<AiProvider[]> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.providers;

  let providers: AiProvider[] = defaultProvidersFromEnv();
  // Optional chaining: a stale generated Prisma client (dev server started
  // before `prisma generate` picked up AiProviderConfig) has no such model —
  // fall back to env defaults instead of crashing.
  const rows = await prisma.aiProviderConfig
    ?.findMany({ orderBy: [{ sortOrder: "asc" }, { key: "asc" }] })
    .catch(() => []);
  if (rows && rows.length > 0) {
    const envDefaults = new Map(defaultProvidersFromEnv().map((p) => [p.key, p]));
    providers = rows.map((r) => {
      const dbKey = r.apiKeyEnc ? decryptApiKey(r.apiKeyEnc) : null;
      const envKey = (r.apiKeyEnv ? process.env[r.apiKeyEnv]?.trim() || null : null) || envDefaults.get(r.key)?.apiKey || null;
      return {
        key: r.key,
        label: r.label,
        kind: r.kind === "gemini" ? "gemini" : "openai",
        baseUrl: r.baseUrl,
        models: Array.isArray(r.models) ? r.models : [],
        enabled: r.enabled,
        sortOrder: r.sortOrder,
        apiKey: dbKey ?? envKey ?? null,
        apiKeySource: dbKey ? "db" : envKey ? "env" : null,
      } satisfies AiProvider;
    });
  }
  cache = { at: Date.now(), providers };
  return providers;
}

export async function getAiProvider(key: string): Promise<AiProvider | null> {
  const all = await getAiProviders();
  return all.find((p) => p.key === key) ?? null;
}

// ---------------------------------------------------------------------------
// Save (full-list replace from settings UI)
// ---------------------------------------------------------------------------
export interface AiProviderInput {
  key: string;
  label: string;
  kind: AiProviderKind;
  baseUrl?: string | null;
  models: string[];
  enabled: boolean;
  /** non-empty = set new key; null = clear stored key; undefined/"" = keep */
  apiKey?: string | null;
  apiKeyEnv?: string | null;
}

export async function saveAiProviders(inputs: AiProviderInput[]): Promise<void> {
  if (!prisma.aiProviderConfig) {
    throw new Error("Model AiProviderConfig tidak ada di Prisma client — jalankan: npx prisma generate, lalu restart dev server.");
  }
  const existing = new Map(
    (await prisma.aiProviderConfig.findMany()).map((r) => [r.key, r.apiKeyEnc]),
  );
  await prisma.$transaction(async (tx) => {
    await tx.aiProviderConfig.deleteMany({ where: { key: { notIn: inputs.map((i) => i.key) } } });
    for (let idx = 0; idx < inputs.length; idx++) {
      const p = inputs[idx];
      let apiKeyEnc: string | null | undefined;
      if (p.apiKey === null) apiKeyEnc = null;
      else if (p.apiKey) apiKeyEnc = encryptApiKey(p.apiKey);
      else apiKeyEnc = existing.get(p.key) ?? undefined; // keep

      await tx.aiProviderConfig.upsert({
        where: { key: p.key },
        create: {
          key: p.key, label: p.label, kind: p.kind, baseUrl: p.baseUrl ?? null,
          apiKeyEnc: apiKeyEnc ?? null, apiKeyEnv: p.apiKeyEnv ?? null,
          models: p.models, enabled: p.enabled, sortOrder: idx,
        },
        update: {
          label: p.label, kind: p.kind, baseUrl: p.baseUrl ?? null,
          ...(apiKeyEnc !== undefined ? { apiKeyEnc } : {}),
          apiKeyEnv: p.apiKeyEnv ?? null,
          models: p.models, enabled: p.enabled, sortOrder: idx,
        },
      });
    }
  });
  invalidateAiConfigCache();
}
