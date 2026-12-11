"use client";

import { useCallback, useEffect, useState } from "react";
import AdminBackButton from "@/components/AdminBackButton";

interface Ticket {
  id: string;
  type: string;
  seriesTitle: string | null;
  chapter: number | null;
  message: string;
  replyEmail: string | null;
  status: string;
  createdAt: string;
}

const TYPE_LABELS: Record<string, string> = {
  spoiler: "Report a Spoiler",
  data: "Report a Data Issue",
  series: "Request a Series",
  other: "General Question",
};

const TYPE_CLS: Record<string, string> = {
  spoiler: "bg-rose-500/10 text-rose-300 ring-rose-500/30",
  data: "bg-amber-500/10 text-amber-300 ring-amber-500/30",
  series: "bg-sky-500/10 text-sky-300 ring-sky-500/30",
  other: "bg-white/5 text-slate-300 ring-white/15",
};

const STATUSES = ["OPEN", "IN_PROGRESS", "DONE"] as const;
const STATUS_LABELS: Record<string, string> = {
  OPEN: "Open",
  IN_PROGRESS: "In Progress",
  DONE: "Done",
};

export default function AdminTicketsPage() {
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<string>("ALL");

  const load = useCallback(async (status: string) => {
    setLoading(true);
    setError(null);
    try {
      const qs = status === "ALL" ? "" : `?status=${encodeURIComponent(status)}`;
      const res = await fetch(`/api/admin/tickets${qs}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setTickets((await res.json()) as Ticket[]);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/admin/tickets");
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as Ticket[];
        if (!cancelled) setTickets(data);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const changeFilter = (status: string) => {
    setFilter(status);
    void load(status);
  };

  const changeStatus = async (id: string, status: string) => {
    setError(null);
    try {
      const res = await fetch(`/api/admin/tickets/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setTickets((prev) => prev.map((t) => (t.id === id ? { ...t, status } : t)));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const removeTicket = async (id: string) => {
    if (!window.confirm("Delete this ticket permanently?")) return;
    setError(null);
    try {
      const res = await fetch(`/api/admin/tickets/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setTickets((prev) => prev.filter((t) => t.id !== id));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const filterCls = (active: boolean) =>
    `px-3.5 py-1.5 rounded-full text-xs font-semibold transition-colors ${
      active
        ? "bg-white/[0.08] text-[#a5b4fc] ring-1 ring-white/10"
        : "text-slate-400 hover:bg-white/5 hover:text-slate-200"
    }`;

  return (
    <main className="max-w-4xl mx-auto px-4 py-8 text-slate-200">
      <AdminBackButton className="mb-4" />
      <h1 className="text-2xl font-bold text-white">Support Tickets</h1>
      <p className="text-sm text-slate-400 mt-1">
        Submissions from <span className="font-mono">/contact</span> (reports, series requests, general questions).
      </p>

      <div className="mt-5 flex items-center gap-2 flex-wrap">
        <button type="button" onClick={() => changeFilter("ALL")} className={filterCls(filter === "ALL")}>
          All
        </button>
        {STATUSES.map((s) => (
          <button key={s} type="button" onClick={() => changeFilter(s)} className={filterCls(filter === s)}>
            {STATUS_LABELS[s]}
          </button>
        ))}
      </div>

      {error && (
        <div className="mt-4 rounded-lg bg-red-500/10 ring-1 ring-red-500/40 text-red-300 px-3 py-2 text-sm">{error}</div>
      )}
      {loading && <p className="mt-6 text-slate-400">Memuat…</p>}

      {!loading && tickets.length === 0 && (
        <p className="mt-6 text-slate-500 text-sm">No tickets{filter !== "ALL" ? ` with status ${filter.replace("_", " ")}` : ""} yet.</p>
      )}

      <div className="mt-6 space-y-4">
        {tickets.map((t) => (
          <section key={t.id} className="rounded-2xl bg-white/[0.03] ring-1 ring-white/10 p-4 space-y-3">
            <div className="flex items-center gap-2 flex-wrap">
              <span className={`text-[11px] rounded-full px-2 py-0.5 ring-1 font-semibold ${TYPE_CLS[t.type] ?? TYPE_CLS.other}`}>
                {TYPE_LABELS[t.type] ?? t.type}
              </span>
              {(t.seriesTitle || t.chapter !== null) && (
                <span className="text-sm text-slate-200 font-medium">
                  {t.seriesTitle}
                  {t.seriesTitle && t.chapter !== null ? " · " : ""}
                  {t.chapter !== null ? `Chapter ${t.chapter}` : ""}
                </span>
              )}
              <span className="ml-auto text-[11px] text-slate-500 tabular-nums">
                {new Date(t.createdAt).toLocaleString()}
              </span>
            </div>

            <p className="text-sm text-slate-300 leading-relaxed whitespace-pre-wrap break-words">{t.message}</p>

            <div className="flex items-center gap-3 flex-wrap pt-1">
              {t.replyEmail && (
                <a
                  href={`mailto:${t.replyEmail}`}
                  className="text-xs text-indigo-300 hover:text-indigo-200 underline underline-offset-2"
                >
                  Reply to {t.replyEmail}
                </a>
              )}
              <label className="ml-auto inline-flex items-center gap-2 text-xs text-slate-400">
                Status
                <select
                  value={t.status}
                  onChange={(e) => void changeStatus(t.id, e.target.value)}
                  className="rounded-lg bg-[#0A0B0D] ring-1 ring-white/10 px-2 py-1.5 text-xs text-slate-100 outline-none"
                >
                  {STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {STATUS_LABELS[s]}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                onClick={() => void removeTicket(t.id)}
                className="text-xs font-semibold text-rose-300 hover:text-rose-200 px-2.5 py-1.5 rounded-lg bg-rose-500/10 ring-1 ring-rose-500/30 transition-colors"
              >
                Delete
              </button>
            </div>
          </section>
        ))}
      </div>
    </main>
  );
}
