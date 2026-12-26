"use client";

import { useCallback, useEffect, useState } from "react";
import AdminBackButton from "@/components/AdminBackButton";

interface ProviderRow {
  key: string;
  label: string;
  kind: "gemini" | "openai";
  baseUrl: string | null;
  models: string[];
  enabled: boolean;
  sortOrder: number;
  apiKeyMasked: string | null;
  apiKeySource: "db" | "env" | null;
  /** local-only: typed new key ("" = keep stored) */
  apiKeyInput?: string;
  clearKey?: boolean;
}

interface ExtractionRow {
  temperature: number;
  maxTokens: number;
  promptChars: number;
  geminiTimeoutSec: number;
  requestTimeoutSec: number;
}

interface MonitorRow {
  baseUrl: string;
  model: string;
  apiKeySet: boolean;
  apiKeyMasked: string | null;
  fallbackBaseUrl: string;
  fallbackModel: string;
  fallbackApiKeySet: boolean;
  fallbackApiKeyMasked: string | null;
  fallback2BaseUrl: string;
  fallback2Model: string;
  fallback2ApiKeySet: boolean;
  fallback2ApiKeyMasked: string | null;
}

const DEFAULT_EXTRACTION: ExtractionRow = {
  temperature: 0.2, maxTokens: 8192, promptChars: 12000, geminiTimeoutSec: 60, requestTimeoutSec: 240,
};

const EMPTY_MONITOR: MonitorRow = {
  baseUrl: "", model: "", apiKeySet: false, apiKeyMasked: null,
  fallbackBaseUrl: "", fallbackModel: "", fallbackApiKeySet: false, fallbackApiKeyMasked: null,
  fallback2BaseUrl: "", fallback2Model: "", fallback2ApiKeySet: false, fallback2ApiKeyMasked: null,
};

function slugify(label: string): string {
  return label.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

export default function AiSettingsPage() {
  const [providers, setProviders] = useState<ProviderRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [newLabel, setNewLabel] = useState("");
  const [newKind, setNewKind] = useState<"gemini" | "openai">("openai");
  const [newBaseUrl, setNewBaseUrl] = useState("");

  const [extraction, setExtraction] = useState<ExtractionRow>(DEFAULT_EXTRACTION);

  const [monitor, setMonitor] = useState<MonitorRow>(EMPTY_MONITOR);
  const [monitorKeyInput, setMonitorKeyInput] = useState("");
  const [monitorClearKey, setMonitorClearKey] = useState(false);
  const [monitorFallbackKeyInput, setMonitorFallbackKeyInput] = useState("");
  const [monitorFallbackClearKey, setMonitorFallbackClearKey] = useState(false);
  const [monitorFallback2KeyInput, setMonitorFallback2KeyInput] = useState("");
  const [monitorFallback2ClearKey, setMonitorFallback2ClearKey] = useState(false);
  const [monitorSaving, setMonitorSaving] = useState(false);
  const [monitorMsg, setMonitorMsg] = useState<string | null>(null);
  const [monitorError, setMonitorError] = useState<string | null>(null);

  const applyData = (data: { providers?: ProviderRow[]; extraction?: ExtractionRow }) => {
    setProviders((data.providers ?? []).map((p) => ({ ...p, apiKeyInput: "", clearKey: false })));
    if (data.extraction) setExtraction({ ...DEFAULT_EXTRACTION, ...data.extraction });
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/ai-settings");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      applyData(await res.json());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/admin/ai-settings")
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data) => { if (!cancelled) applyData(data); })
      .catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : String(e)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/admin/monitor-settings")
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data: MonitorRow) => {
        if (!cancelled) setMonitor({ ...EMPTY_MONITOR, ...data });
      })
      .catch((e) => { if (!cancelled) setMonitorError(e instanceof Error ? e.message : String(e)); });
    return () => { cancelled = true; };
  }, []);

  const saveMonitor = async () => {
    setMonitorSaving(true); setMonitorMsg(null); setMonitorError(null);
    try {
      const res = await fetch("/api/admin/monitor-settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          baseUrl: monitor.baseUrl,
          model: monitor.model,
          apiKey: monitorClearKey ? null : monitorKeyInput.trim() ? monitorKeyInput.trim() : undefined,
          fallbackBaseUrl: monitor.fallbackBaseUrl,
          fallbackModel: monitor.fallbackModel,
          fallbackApiKey: monitorFallbackClearKey
            ? null
            : monitorFallbackKeyInput.trim()
              ? monitorFallbackKeyInput.trim()
              : undefined,
          fallback2BaseUrl: monitor.fallback2BaseUrl,
          fallback2Model: monitor.fallback2Model,
          fallback2ApiKey: monitorFallback2ClearKey
            ? null
            : monitorFallback2KeyInput.trim()
              ? monitorFallback2KeyInput.trim()
              : undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as { error?: string }).error || `HTTP ${res.status}`);
      const {
        baseUrl, model, apiKeySet, apiKeyMasked,
        fallbackBaseUrl, fallbackModel, fallbackApiKeySet, fallbackApiKeyMasked,
        fallback2BaseUrl, fallback2Model, fallback2ApiKeySet, fallback2ApiKeyMasked,
      } = data as MonitorRow;
      setMonitor({
        baseUrl: baseUrl ?? "",
        model: model ?? "",
        apiKeySet: !!apiKeySet,
        apiKeyMasked: apiKeyMasked ?? null,
        fallbackBaseUrl: fallbackBaseUrl ?? "",
        fallbackModel: fallbackModel ?? "",
        fallbackApiKeySet: !!fallbackApiKeySet,
        fallbackApiKeyMasked: fallbackApiKeyMasked ?? null,
        fallback2BaseUrl: fallback2BaseUrl ?? "",
        fallback2Model: fallback2Model ?? "",
        fallback2ApiKeySet: !!fallback2ApiKeySet,
        fallback2ApiKeyMasked: fallback2ApiKeyMasked ?? null,
      });
      setMonitorKeyInput(""); setMonitorClearKey(false);
      setMonitorFallbackKeyInput(""); setMonitorFallbackClearKey(false);
      setMonitorFallback2KeyInput(""); setMonitorFallback2ClearKey(false);
      setMonitorMsg("LLM Monitor tersimpan. Berlaku pada batch berikutnya.");
    } catch (e) {
      setMonitorError(e instanceof Error ? e.message : String(e));
    } finally {
      setMonitorSaving(false);
    }
  };

  const move = (idx: number, dir: -1 | 1) => {
    setProviders((prev) => {
      const next = [...prev];
      const j = idx + dir;
      if (j < 0 || j >= next.length) return prev;
      [next[idx], next[j]] = [next[j], next[idx]];
      return next;
    });
  };

  const patch = (idx: number, upd: Partial<ProviderRow>) =>
    setProviders((prev) => prev.map((p, i) => (i === idx ? { ...p, ...upd } : p)));

  const addProvider = () => {
    const key = slugify(newLabel);
    if (!key) return;
    if (providers.some((p) => p.key === key)) { setError(`Key "${key}" sudah dipakai`); return; }
    setError(null);
    setProviders((prev) => [...prev, {
      key, label: newLabel.trim(), kind: newKind,
      baseUrl: newKind === "openai" ? newBaseUrl.trim() || null : null,
      models: [], enabled: true, sortOrder: prev.length,
      apiKeyMasked: null, apiKeySource: null, apiKeyInput: "", clearKey: false,
    }]);
    setNewLabel(""); setNewBaseUrl("");
  };

  const save = async () => {
    setSaving(true); setMsg(null); setError(null);
    try {
      const res = await fetch("/api/admin/ai-settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          extraction: {
            temperature: Number(extraction.temperature),
            maxTokens: Number(extraction.maxTokens),
            promptChars: Number(extraction.promptChars),
            geminiTimeoutSec: Number(extraction.geminiTimeoutSec),
            requestTimeoutSec: Number(extraction.requestTimeoutSec),
          },
          providers: providers.map((p) => ({
            key: p.key, label: p.label, kind: p.kind, baseUrl: p.baseUrl,
            models: p.models, enabled: p.enabled,
            apiKey: p.clearKey ? null : p.apiKeyInput?.trim() ? p.apiKeyInput.trim() : undefined,
          })),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as { error?: string }).error || `HTTP ${res.status}`);
      setMsg(`Tersimpan (${(data as { count?: number }).count ?? providers.length} provider). Berlaku maks. 30 detik.`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const inputCls = "bg-black/30 ring-1 ring-white/10 rounded-lg px-3 py-2 text-sm text-white w-full focus:outline-none focus:ring-amber-400/60";
  const labelCls = "text-[11px] uppercase tracking-wider text-slate-400 font-semibold";

  return (
    <main className="max-w-4xl mx-auto px-4 py-8 text-slate-200">
      <AdminBackButton className="mb-4" />
      <h1 className="text-2xl font-bold text-white">AI Provider Settings</h1>
      <p className="text-sm text-slate-400 mt-1">
        Urutan dicoba atas ke bawah. Tambah provider OpenAI-compatible (cukup base URL + model + key) tanpa ubah kode.
        Key disimpan terenkripsi di DB; yang sudah terisi env tetap dipakai bila key DB kosong.
      </p>

      {error && <div className="mt-4 rounded-lg bg-red-500/10 ring-1 ring-red-500/40 text-red-300 px-3 py-2 text-sm">{error}</div>}
      {msg && <div className="mt-4 rounded-lg bg-emerald-500/10 ring-1 ring-emerald-500/40 text-emerald-300 px-3 py-2 text-sm">{msg}</div>}
      {loading && <p className="mt-6 text-slate-400">Memuat…</p>}

      <div className="mt-6 space-y-4">
        {providers.map((p, idx) => (
          <section key={p.key} className="rounded-2xl bg-white/[0.03] ring-1 ring-white/10 p-4 space-y-3">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-mono text-xs bg-white/10 rounded px-2 py-0.5">#{idx + 1}</span>
              <input className={`${inputCls} !w-44`} value={p.label} onChange={(e) => patch(idx, { label: e.target.value })} aria-label="Label" />
              <span className="text-xs text-slate-400 font-mono">{p.key}</span>
              <span className="text-[11px] rounded-full px-2 py-0.5 ring-1 ring-white/15 text-slate-300">{p.kind}</span>
              <label className="ml-auto flex items-center gap-2 text-sm cursor-pointer">
                <input type="checkbox" checked={p.enabled} onChange={(e) => patch(idx, { enabled: e.target.checked })} />
                Aktif
              </label>
              <button type="button" onClick={() => move(idx, -1)} disabled={idx === 0} className="px-2 py-1 rounded bg-white/5 hover:bg-white/10 disabled:opacity-30 cursor-pointer" aria-label="Naik">↑</button>
              <button type="button" onClick={() => move(idx, 1)} disabled={idx === providers.length - 1} className="px-2 py-1 rounded bg-white/5 hover:bg-white/10 disabled:opacity-30 cursor-pointer" aria-label="Turun">↓</button>
              <button type="button" onClick={() => setProviders((prev) => prev.filter((_, i) => i !== idx))} className="px-2 py-1 rounded bg-red-500/15 text-red-300 hover:bg-red-500/25 cursor-pointer">Hapus</button>
            </div>

            {p.kind === "openai" && (
              <div>
                <label className={labelCls}>Base URL</label>
                <input className={inputCls} value={p.baseUrl ?? ""} onChange={(e) => patch(idx, { baseUrl: e.target.value })} placeholder="https://api.example.com/v1" />
              </div>
            )}

            <div>
              <label className={labelCls}>Models (satu per baris, urutan fallback)</label>
              <textarea
                className={`${inputCls} font-mono text-xs h-24`}
                value={p.models.join("\n")}
                onChange={(e) => patch(idx, { models: e.target.value.split("\n").map((m) => m.trim()).filter(Boolean) })}
                placeholder={"model-pertama\nditolak-model-kedua"}
              />
            </div>

            <div>
              <label className={labelCls}>API Key {p.apiKeyMasked ? `— tersimpan ${p.apiKeyMasked} (${p.apiKeySource})` : "— belum terisi"}</label>
              <input
                type="password" autoComplete="new-password"
                className={inputCls}
                value={p.apiKeyInput ?? ""}
                onChange={(e) => patch(idx, { apiKeyInput: e.target.value, clearKey: false })}
                placeholder={p.apiKeyMasked ? "Ketik untuk mengganti; kosong = tetap" : "sk-…"}
              />
              {p.apiKeyMasked && (
                <label className="flex items-center gap-2 text-xs text-slate-400 mt-1.5 cursor-pointer">
                  <input type="checkbox" checked={!!p.clearKey} onChange={(e) => patch(idx, { clearKey: e.target.checked })} />
                  Kosongkan key tersimpan (kembali ke env bila ada)
                </label>
              )}
            </div>
          </section>
        ))}
      </div>

      <section className="mt-6 rounded-2xl bg-white/[0.03] ring-1 ring-white/10 p-4 space-y-3">
        <h2 className="font-semibold text-white">Tambah Provider</h2>
        <div className="grid sm:grid-cols-4 gap-2">
          <input className={inputCls} value={newLabel} onChange={(e) => setNewLabel(e.target.value)} placeholder="Label, mis. DeepSeek" />
          <select className={inputCls} value={newKind} onChange={(e) => setNewKind(e.target.value as "gemini" | "openai")}>
            <option value="openai">OpenAI-compatible</option>
            <option value="gemini">Gemini</option>
          </select>
          <input className={inputCls} value={newBaseUrl} onChange={(e) => setNewBaseUrl(e.target.value)} placeholder={newKind === "openai" ? "https://api.deepseek.com/v1" : "—"} disabled={newKind === "gemini"} />
          <button type="button" onClick={addProvider} disabled={!newLabel.trim()} className="px-3 py-2 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-40 font-medium cursor-pointer">+ Tambah</button>
        </div>
        <p className="text-xs text-slate-500">Key provider baru diisi pada kartu provider setelah ditambah, lalu Simpan.</p>
      </section>

      <section className="mt-6 rounded-2xl bg-white/[0.03] ring-1 ring-white/10 p-4 space-y-3">
        <h2 className="font-semibold text-white">Extraction Tuning</h2>
        <p className="text-xs text-slate-500 leading-relaxed">
          Berlaku untuk semua jalur parsing (Gemini, OpenAI-compatible, sintesis fallback).
          Temperature rendah = lebih patuh teks sumber. promptChars = budget karakter wikitext yang dikirim ke model;
          naikkan untuk lore lebih kaya, dengan biaya token + risiko rate-limit TPM di tier gratis.
          Timeout: panggilan yang lewat batas dianggap gagal dan lanjut ke model/provider berikutnya —
          batas kecil mempercepat kegagalan, batas besar memberi model lambat ruang menyelesaikan JSON.
        </p>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <div>
            <label className={labelCls}>Temperature (0–1)</label>
            <input type="number" min={0} max={1} step={0.05} className={inputCls} value={extraction.temperature}
              onChange={(e) => setExtraction((v) => ({ ...v, temperature: Number(e.target.value) }))} />
          </div>
          <div>
            <label className={labelCls}>Max tokens output</label>
            <input type="number" min={256} step={512} className={inputCls} value={extraction.maxTokens}
              onChange={(e) => setExtraction((v) => ({ ...v, maxTokens: Number(e.target.value) }))} />
          </div>
          <div>
            <label className={labelCls}>Prompt chars</label>
            <input type="number" min={2000} step={1000} className={inputCls} value={extraction.promptChars}
              onChange={(e) => setExtraction((v) => ({ ...v, promptChars: Number(e.target.value) }))} />
          </div>
          <div>
            <label className={labelCls}>Timeout Gemini (detik)</label>
            <input type="number" min={5} step={5} className={inputCls} value={extraction.geminiTimeoutSec}
              onChange={(e) => setExtraction((v) => ({ ...v, geminiTimeoutSec: Number(e.target.value) }))} />
          </div>
          <div>
            <label className={labelCls}>Timeout request (detik)</label>
            <input type="number" min={10} step={10} className={inputCls} value={extraction.requestTimeoutSec}
              onChange={(e) => setExtraction((v) => ({ ...v, requestTimeoutSec: Number(e.target.value) }))} />
          </div>
        </div>
      </section>

      <button
        type="button" onClick={save} disabled={saving || providers.length === 0}
        className="mt-6 px-5 py-2.5 rounded-full bg-amber-400 text-black font-semibold hover:bg-amber-300 disabled:opacity-50 cursor-pointer"
      >
        {saving ? "Menyimpan…" : "Simpan Settings"}
      </button>

      <section className="mt-10 rounded-2xl bg-white/[0.03] ring-1 ring-white/10 p-4 space-y-3">
        <h2 className="font-semibold text-white">LLM Monitor (Read-only)</h2>
        <p className="text-xs text-slate-500 leading-relaxed">
          Provider terpisah dari AI extraction. Dipanggil sekali setelah batch selesai untuk menganalisis log + audit;
          tidak mengubah kode/DB. Endpoint harus OpenAI-compatible dan base URL diawali https://.
          Provider fallback dicoba otomatis secara berurutan bila provider sebelumnya gagal (timeout, network, HTTP 4xx/5xx, respons kosong, iklan, atau terpotong).
          Kosongkan semua Base URL dan Model untuk menonaktifkan. Disimpan di /opt/constella/.env.monitor.
        </p>
        {monitorError && <div className="rounded-lg bg-red-500/10 ring-1 ring-red-500/40 text-red-300 px-3 py-2 text-sm">{monitorError}</div>}
        {monitorMsg && <div className="rounded-lg bg-emerald-500/10 ring-1 ring-emerald-500/40 text-emerald-300 px-3 py-2 text-sm">{monitorMsg}</div>}
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="rounded-xl bg-black/20 ring-1 ring-white/5 p-3 space-y-3">
            <h3 className="text-sm font-semibold text-white">Provider utama</h3>
            <div>
              <label className={labelCls}>Base URL</label>
              <input
                className={inputCls}
                value={monitor.baseUrl}
                onChange={(e) => setMonitor((v) => ({ ...v, baseUrl: e.target.value }))}
                placeholder="https://api.deepseek.com/v1"
              />
            </div>
            <div>
              <label className={labelCls}>Model</label>
              <input
                className={inputCls}
                value={monitor.model}
                onChange={(e) => setMonitor((v) => ({ ...v, model: e.target.value }))}
                placeholder="deepseek-chat"
              />
            </div>
            <div>
              <label className={labelCls}>
                {monitor.apiKeyMasked ? `API Key — tersimpan ${monitor.apiKeyMasked}` : "API Key — belum terisi"}
              </label>
              <input
                type="password" autoComplete="new-password"
                className={inputCls}
                value={monitorKeyInput}
                onChange={(e) => { setMonitorKeyInput(e.target.value); setMonitorClearKey(false); }}
                placeholder={monitor.apiKeySet ? "Ketik untuk mengganti; kosong = tetap" : "sk-…"}
              />
              {monitor.apiKeySet && (
                <label className="flex items-center gap-2 text-xs text-slate-400 mt-1.5 cursor-pointer">
                  <input type="checkbox" checked={monitorClearKey} onChange={(e) => setMonitorClearKey(e.target.checked)} />
                  Kosongkan API key tersimpan
                </label>
              )}
            </div>
          </div>

          <div className="rounded-xl bg-black/20 ring-1 ring-white/5 p-3 space-y-3">
            <h3 className="text-sm font-semibold text-white">Fallback (opsional)</h3>
            <div>
              <label className={labelCls}>Base URL fallback</label>
              <input
                className={inputCls}
                value={monitor.fallbackBaseUrl}
                onChange={(e) => setMonitor((v) => ({ ...v, fallbackBaseUrl: e.target.value }))}
                placeholder="https://api.example.com/v1"
              />
            </div>
            <div>
              <label className={labelCls}>Model fallback</label>
              <input
                className={inputCls}
                value={monitor.fallbackModel}
                onChange={(e) => setMonitor((v) => ({ ...v, fallbackModel: e.target.value }))}
                placeholder="model-cadangan"
              />
            </div>
            <div>
              <label className={labelCls}>
                {monitor.fallbackApiKeyMasked ? `API Key — tersimpan ${monitor.fallbackApiKeyMasked}` : "API Key — belum terisi"}
              </label>
              <input
                type="password" autoComplete="new-password"
                className={inputCls}
                value={monitorFallbackKeyInput}
                onChange={(e) => { setMonitorFallbackKeyInput(e.target.value); setMonitorFallbackClearKey(false); }}
                placeholder={monitor.fallbackApiKeySet ? "Ketik untuk mengganti; kosong = tetap" : "sk-…"}
              />
              {monitor.fallbackApiKeySet && (
                <label className="flex items-center gap-2 text-xs text-slate-400 mt-1.5 cursor-pointer">
                  <input type="checkbox" checked={monitorFallbackClearKey} onChange={(e) => setMonitorFallbackClearKey(e.target.checked)} />
                  Kosongkan API key fallback tersimpan
                </label>
              )}
            </div>
          </div>

          <div className="rounded-xl bg-black/20 ring-1 ring-white/5 p-3 space-y-3">
            <h3 className="text-sm font-semibold text-white">Fallback 2 (opsional)</h3>
            <div>
              <label className={labelCls}>Base URL fallback 2</label>
              <input
                className={inputCls}
                value={monitor.fallback2BaseUrl}
                onChange={(e) => setMonitor((v) => ({ ...v, fallback2BaseUrl: e.target.value }))}
                placeholder="https://api.example.com/v1"
              />
            </div>
            <div>
              <label className={labelCls}>Model fallback 2</label>
              <input
                className={inputCls}
                value={monitor.fallback2Model}
                onChange={(e) => setMonitor((v) => ({ ...v, fallback2Model: e.target.value }))}
                placeholder="model-cadangan-2"
              />
            </div>
            <div>
              <label className={labelCls}>
                {monitor.fallback2ApiKeyMasked ? `API Key — tersimpan ${monitor.fallback2ApiKeyMasked}` : "API Key — belum terisi"}
              </label>
              <input
                type="password" autoComplete="new-password"
                className={inputCls}
                value={monitorFallback2KeyInput}
                onChange={(e) => { setMonitorFallback2KeyInput(e.target.value); setMonitorFallback2ClearKey(false); }}
                placeholder={monitor.fallback2ApiKeySet ? "Ketik untuk mengganti; kosong = tetap" : "sk-…"}
              />
              {monitor.fallback2ApiKeySet && (
                <label className="flex items-center gap-2 text-xs text-slate-400 mt-1.5 cursor-pointer">
                  <input type="checkbox" checked={monitorFallback2ClearKey} onChange={(e) => setMonitorFallback2ClearKey(e.target.checked)} />
                  Kosongkan API key fallback 2 tersimpan
                </label>
              )}
            </div>
          </div>
        </div>
        <button
          type="button" onClick={saveMonitor} disabled={monitorSaving}
          className="px-5 py-2.5 rounded-full bg-amber-400 text-black font-semibold hover:bg-amber-300 disabled:opacity-50 cursor-pointer"
        >
          {monitorSaving ? "Menyimpan…" : "Simpan LLM Monitor"}
        </button>
      </section>
    </main>
  );
}
