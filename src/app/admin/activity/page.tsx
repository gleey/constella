"use client";

/**
 * /admin/activity — persistent sync history.
 *
 * Reads SyncLog rows written by background-sync's addLog, so the history
 * survives server restarts (the in-memory panel on /admin does not).
 */

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";

interface SyncLogEntry {
  id: string;
  mode: string;
  level: string;
  message: string;
  createdAt: string;
}

interface ActivityResponse {
  logs: SyncLogEntry[];
  counts: { catalog: number; lore: number; total: number };
}

interface SyncStatus {
  isRunning: boolean;
  syncMode: string | null;
  progress: number;
  currentSeries: string;
  currentCharacter: string;
  lastCatalogSync: string | null;
  lastLoreSync: string | null;
}

function adminBasePath(): string {
  if (typeof window === "undefined") return "/admin";
  const segs = window.location.pathname.split("/").filter(Boolean);
  return segs.length > 0 ? `/${segs[0]}` : "/admin";
}

const LEVEL_STYLES: Record<string, string> = {
  error: "text-rose-300 bg-rose-500/10 ring-rose-500/25",
  warn: "text-amber-300 bg-amber-500/10 ring-amber-500/25",
  success: "text-emerald-300 bg-emerald-500/10 ring-emerald-500/25",
  info: "text-slate-300 bg-white/5 ring-white/10",
};

const MODE_STYLES: Record<string, string> = {
  catalog: "text-sky-300 bg-sky-400/10 ring-sky-400/25",
  lore: "text-[#c4b5fd] bg-[#a78bfa]/10 ring-[#a78bfa]/25",
  system: "text-slate-400 bg-white/5 ring-white/10",
};

function formatTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString(undefined, {
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export default function AdminActivityPage() {
  const [mode, setMode] = useState<"all" | "catalog" | "lore" | "system">("all");
  const [data, setData] = useState<ActivityResponse | null>(null);
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    const load = async () => {
      try {
        const [activityRes, statusRes] = await Promise.all([
          fetch(`/api/admin/activity?mode=${mode}&limit=200`),
          fetch("/api/admin/sync"),
        ]);
        if (!active) return;
        if (!activityRes.ok) {
          setError(activityRes.status === 401 ? "Sesi admin tidak valid. Login ulang." : `Gagal memuat log (${activityRes.status})`);
          return;
        }
        setError(null);
        setData(await activityRes.json());
        if (statusRes.ok) setStatus(await statusRes.json());
      } catch {
        if (active) setError("Tidak dapat menghubungi server.");
      } finally {
        if (active) setLoading(false);
      }
    };

    load();
    if (!autoRefresh) return () => { active = false; };
    const timer = setInterval(load, 5000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [mode, autoRefresh]);

  const logs = useMemo(() => data?.logs ?? [], [data]);
  const lastCatalog = status?.lastCatalogSync ? formatTime(status.lastCatalogSync) : "—";
  const lastLore = status?.lastLoreSync ? formatTime(status.lastLoreSync) : "—";

  return (
    <div className="min-h-screen bg-[#0b0f19] aurora text-slate-100">
      <header className="border-b border-white/5 bg-[#0b0f19]/80 backdrop-blur-xl">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2.5 mb-2">
                <span className="rounded-full bg-white/5 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-[#a5b4fc] ring-1 ring-white/10">
                  Admin · Sync Log
                </span>
                {status?.isRunning && (
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-300">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
                    {status.syncMode === "lore" ? "Lore sync" : "Catalog sync"} {status.progress}%
                  </span>
                )}
              </div>
              <h1 className="text-2xl font-bold tracking-tight text-white">Sync Activity</h1>
              <p className="text-xs text-slate-400 mt-1">
                Riwayat sinkronisasi katalog &amp; lore/relasi (tersimpan di database, 30 hari terakhir).
              </p>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <button
                onClick={() => setAutoRefresh((v) => !v)}
                className={`px-3.5 py-2 rounded-full text-xs font-semibold ring-1 transition-colors cursor-pointer ${
                  autoRefresh
                    ? "bg-emerald-400/10 text-emerald-300 ring-emerald-400/25 hover:bg-emerald-400/20"
                    : "bg-white/5 text-slate-300 ring-white/10 hover:bg-white/10"
                }`}
                title="Muat ulang otomatis tiap 5 detik"
              >
                {autoRefresh ? "Auto-refresh: On" : "Auto-refresh: Off"}
              </button>
              <Link
                href={adminBasePath()}
                className="px-4 py-2 rounded-full bg-white/5 hover:bg-white/10 text-slate-300 text-xs font-medium ring-1 ring-white/10 transition-colors"
              >
                Kembali ke Dashboard
              </Link>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3">
            <div className="rounded-xl bg-white/[0.03] ring-1 ring-white/10 px-3 py-2.5">
              <p className="text-[10px] uppercase tracking-wider text-slate-500">Catalog events</p>
              <p className="text-lg font-bold text-sky-300">{data?.counts.catalog ?? 0}</p>
            </div>
            <div className="rounded-xl bg-white/[0.03] ring-1 ring-white/10 px-3 py-2.5">
              <p className="text-[10px] uppercase tracking-wider text-slate-500">Lore events</p>
              <p className="text-lg font-bold text-[#c4b5fd]">{data?.counts.lore ?? 0}</p>
            </div>
            <div className="rounded-xl bg-white/[0.03] ring-1 ring-white/10 px-3 py-2.5">
              <p className="text-[10px] uppercase tracking-wider text-slate-500">Last catalog</p>
              <p className="text-[11px] font-semibold text-slate-200 truncate">{lastCatalog}</p>
            </div>
            <div className="rounded-xl bg-white/[0.03] ring-1 ring-white/10 px-3 py-2.5">
              <p className="text-[10px] uppercase tracking-wider text-slate-500">Last lore</p>
              <p className="text-[11px] font-semibold text-slate-200 truncate">{lastLore}</p>
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-6">
        <div className="flex flex-wrap gap-2 mb-4">
          {(["all", "catalog", "lore", "system"] as const).map((m) => (
            <button
              key={m}
              onClick={() => setMode(m)}
              className={`px-4 py-2 rounded-full text-xs font-semibold capitalize ring-1 transition-colors cursor-pointer ${
                mode === m
                  ? "bg-white/[0.08] text-[#a5b4fc] ring-white/15"
                  : "bg-transparent text-slate-400 ring-white/5 hover:bg-white/5 hover:text-slate-200"
              }`}
            >
              {m}
            </button>
          ))}
          {status?.currentSeries && status.isRunning && (
            <span className="ml-auto inline-flex items-center text-xs text-[#7dd3fc] px-2.5 py-1 rounded-full bg-[#38bdf8]/10 ring-1 ring-[#38bdf8]/20">
              {status.currentSeries}
              {status.currentCharacter ? ` · ${status.currentCharacter}` : ""}
            </span>
          )}
        </div>

        {error && (
          <div className="mb-4 rounded-xl bg-rose-500/10 px-4 py-3 text-xs text-rose-200 ring-1 ring-rose-500/25">
            {error}
          </div>
        )}

        <div className="rounded-2xl bg-[#0d1322] ring-1 ring-white/10 overflow-hidden">
          {loading && logs.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">Memuat log…</div>
          ) : logs.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              Belum ada log untuk filter ini. Jalankan Catalog Sync atau AI Lore Sync dari dashboard.
            </div>
          ) : (
            <ul className="divide-y divide-white/5 max-h-[70vh] overflow-y-auto">
              {logs.map((log) => (
                <li key={log.id} className="flex items-start gap-3 px-4 py-2.5 text-xs hover:bg-white/[0.02]">
                  <span className="shrink-0 font-mono text-[11px] text-slate-500 pt-0.5 whitespace-nowrap">
                    {formatTime(log.createdAt)}
                  </span>
                  <span
                    className={`shrink-0 px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wide ring-1 ${
                      MODE_STYLES[log.mode] ?? MODE_STYLES.system
                    }`}
                  >
                    {log.mode}
                  </span>
                  <span
                    className={`shrink-0 px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wide ring-1 ${
                      LEVEL_STYLES[log.level] ?? LEVEL_STYLES.info
                    }`}
                  >
                    {log.level}
                  </span>
                  <span className="text-slate-300 break-words min-w-0">{log.message}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <p className="mt-3 text-[11px] text-slate-500">
          Menampilkan {logs.length} log terbaru. Log lebih lama dari 30 hari dibersihkan otomatis saat sync berikutnya berjalan.
        </p>
      </main>
    </div>
  );
}
