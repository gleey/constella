"use client";

/**
 * /admin/console — live tail of the server console.
 *
 * Reads an in-memory ring buffer (last 500 console.log/info/warn/error lines)
 * exposed by /api/admin/console. Server output itself is unchanged.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";

interface ConsoleEntry {
  seq: number;
  level: "log" | "info" | "warn" | "error";
  text: string;
  ts: string;
}

function adminBasePath(): string {
  if (typeof window === "undefined") return "/admin";
  const segs = window.location.pathname.split("/").filter(Boolean);
  return segs.length > 0 ? `/${segs[0]}` : "/admin";
}

const LEVEL_COLORS: Record<string, string> = {
  log: "text-slate-300",
  info: "text-sky-300",
  warn: "text-amber-300",
  error: "text-rose-300",
};

function formatTs(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleTimeString(undefined, { hour12: false }) + "." + String(d.getMilliseconds()).padStart(3, "0");
}

export default function AdminConsolePage() {
  const [entries, setEntries] = useState<ConsoleEntry[]>([]);
  const [level, setLevel] = useState<"all" | "log" | "info" | "warn" | "error">("all");
  const [paused, setPaused] = useState(false);
  const [follow, setFollow] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const cursorRef = useRef(0);
  const pausedRef = useRef(false);
  const levelRef = useRef(level);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  useEffect(() => {
    levelRef.current = level;
  }, [level]);

  const fetchLogs = useCallback(async (reset = false) => {
    if (pausedRef.current && !reset) return;
    const since = reset ? 0 : cursorRef.current;
    try {
      const res = await fetch(`/api/admin/console?since=${since}&level=${levelRef.current}&limit=300`);
      if (!res.ok) {
        setError(res.status === 401 ? "Sesi admin tidak valid. Login ulang." : `Gagal memuat console (${res.status})`);
        return;
      }
      setError(null);
      const data: { entries: ConsoleEntry[]; cursor: number } = await res.json();
      cursorRef.current = data.cursor;
      if (data.entries.length > 0) {
        setEntries((prev) => {
          const next = reset ? data.entries : [...prev, ...data.entries];
          return next.slice(-500);
        });
      } else if (reset) {
        setEntries([]);
      }
    } catch {
      setError("Tidak dapat menghubungi server.");
    }
  }, []);

  // Reset + refetch when the level filter changes.
  useEffect(() => {
    cursorRef.current = 0;
    fetchLogs(true);
  }, [level, fetchLogs]);

  useEffect(() => {
    if (paused) return;
    const timer = setInterval(() => fetchLogs(false), 1500);
    return () => clearInterval(timer);
  }, [paused, fetchLogs]);

  useEffect(() => {
    if (!follow || paused) return;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [entries, follow, paused]);

  return (
    <div className="min-h-screen bg-[#0b0f19] aurora text-slate-100">
      <header className="border-b border-white/5 bg-[#0b0f19]/80 backdrop-blur-xl">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2.5 mb-2">
                <span className="rounded-full bg-white/5 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-[#a5b4fc] ring-1 ring-white/10">
                  Admin · Console
                </span>
                <span
                  className={`inline-flex items-center gap-1.5 text-[11px] font-semibold ${
                    paused ? "text-amber-300" : "text-emerald-300"
                  }`}
                >
                  <span className={`w-2 h-2 rounded-full ${paused ? "bg-amber-400" : "bg-emerald-400 animate-ping"}`} />
                  {paused ? "Paused" : "Live"}
                </span>
              </div>
              <h1 className="text-2xl font-bold tracking-tight text-white">Server Console</h1>
              <p className="text-xs text-slate-400 mt-1">
                Output console server secara langsung (500 baris terakhir, buffer in-memory).
              </p>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <button
                onClick={() => setPaused((v) => !v)}
                className={`px-3.5 py-2 rounded-full text-xs font-semibold ring-1 transition-colors cursor-pointer ${
                  paused
                    ? "bg-emerald-400/10 text-emerald-300 ring-emerald-400/25 hover:bg-emerald-400/20"
                    : "bg-amber-400/10 text-amber-300 ring-amber-400/25 hover:bg-amber-400/20"
                }`}
              >
                {paused ? "Resume" : "Pause"}
              </button>
              <button
                onClick={() => setFollow((v) => !v)}
                className={`px-3.5 py-2 rounded-full text-xs font-semibold ring-1 transition-colors cursor-pointer ${
                  follow
                    ? "bg-white/[0.08] text-[#a5b4fc] ring-white/15"
                    : "bg-white/5 text-slate-300 ring-white/10 hover:bg-white/10"
                }`}
                title="Selalu scroll ke baris terbaru"
              >
                {follow ? "Auto-scroll: On" : "Auto-scroll: Off"}
              </button>
              <button
                onClick={() => {
                  setEntries([]);
                  cursorRef.current = 0;
                }}
                className="px-3.5 py-2 rounded-full bg-white/5 hover:bg-white/10 text-slate-300 text-xs font-semibold ring-1 ring-white/10 transition-colors cursor-pointer"
                title="Kosongkan tampilan (buffer server tidak dihapus)"
              >
                Clear View
              </button>
              <Link
                href={adminBasePath()}
                className="px-4 py-2 rounded-full bg-white/5 hover:bg-white/10 text-slate-300 text-xs font-medium ring-1 ring-white/10 transition-colors"
              >
                Kembali ke Dashboard
              </Link>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            {(["all", "log", "info", "warn", "error"] as const).map((l) => (
              <button
                key={l}
                onClick={() => setLevel(l)}
                className={`px-3.5 py-1.5 rounded-full text-[11px] font-semibold uppercase tracking-wide ring-1 transition-colors cursor-pointer ${
                  level === l
                    ? "bg-white/[0.08] text-[#a5b4fc] ring-white/15"
                    : "bg-transparent text-slate-400 ring-white/5 hover:bg-white/5 hover:text-slate-200"
                }`}
              >
                {l}
              </button>
            ))}
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-6">
        {error && (
          <div className="mb-4 rounded-xl bg-rose-500/10 px-4 py-3 text-xs text-rose-200 ring-1 ring-rose-500/25">
            {error}
          </div>
        )}

        <div className="rounded-2xl bg-black/60 ring-1 ring-white/10 overflow-hidden">
          <div className="flex items-center gap-2 px-4 py-2 border-b border-white/5 bg-white/[0.02]">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-500/70" />
            <span className="w-2.5 h-2.5 rounded-full bg-amber-400/70" />
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400/70" />
            <span className="ml-2 text-[11px] font-mono text-slate-500">constella · server console</span>
            <span className="ml-auto text-[11px] font-mono text-slate-500">{entries.length} baris</span>
          </div>
          <div
            ref={scrollRef}
            className="font-mono text-[11px] leading-relaxed max-h-[72vh] overflow-y-auto px-4 py-3 space-y-0.5"
          >
            {entries.length === 0 ? (
              <p className="text-slate-600">Menunggu output server…</p>
            ) : (
              entries.map((e) => (
                <div key={e.seq} className="flex items-start gap-2">
                  <span className="shrink-0 text-slate-600">{formatTs(e.ts)}</span>
                  <span className={`shrink-0 uppercase ${LEVEL_COLORS[e.level] ?? "text-slate-300"}`}>
                    {e.level}
                  </span>
                  <span className={`whitespace-pre-wrap break-words min-w-0 ${LEVEL_COLORS[e.level] ?? "text-slate-300"}`}>
                    {e.text}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        <p className="mt-3 text-[11px] text-slate-500">
          Buffer hanya menyimpan 500 baris terakhir di memori server. Log sinkronisasi persisten ada di{" "}
          <Link href={`${adminBasePath()}/activity`} className="text-indigo-300 hover:text-indigo-200 underline">
            Sync Activity
          </Link>
          .
        </p>
      </main>
    </div>
  );
}
