"use client";

import { useCallback, useEffect, useState } from "react";

type Health = {
  totalMedia: number;
  totalCharacters: number;
  debutUnknown: number;
  lastAppearanceMissing: number;
  mediaWithoutCharacters: number;
  pendingDrafts: number;
  debutBeyondTotal: number;
  descriptionsBeyondTotal: number;
  statusesBeyondTotal: number;
  relationshipsInvalidRange: number;
  invalidTimelineCount: number;
  debutCoverage: number;
  invalidTimelines: {
    id: string;
    name: string;
    mediaTitle: string;
    introducedAtChapter: number;
    lastAppearanceChapter: number;
  }[];
  recentlySynced: { id: string; title: string; createdAt: string; characters: number }[];
};

export default function AdminDataHealth() {
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState("");
  const [repairing, setRepairing] = useState(false);

  const load = useCallback(async () => {
    setError("");
    try {
      const res = await fetch("/api/admin/health", { cache: "no-store" });
      if (!res.ok) throw new Error("Unable to load data health");
      setHealth(await res.json());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load data health");
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/api/admin/health", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("Unable to load data health"))))
      .then((data) => {
        if (active) setHealth(data);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Unable to load data health");
      });
    return () => {
      active = false;
    };
  }, []);

  const repairTimelines = async () => {
    setRepairing(true);
    setError("");
    try {
      const res = await fetch("/api/admin/health", { method: "POST" });
      if (!res.ok) throw new Error("Timeline repair failed");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Timeline repair failed");
    } finally {
      setRepairing(false);
    }
  };

  const metrics = health
    ? [
        ["Series", health.totalMedia],
        ["Characters", health.totalCharacters],
        ["Known debuts", `${health.debutCoverage}%`],
        ["Unknown debuts", health.debutUnknown],
        ["Missing last appearance", health.lastAppearanceMissing],
        ["Series without cast", health.mediaWithoutCharacters],
        ["Pending drafts", health.pendingDrafts],
        ["Invalid timelines", health.invalidTimelineCount],
        ["Debuts beyond total", health.debutBeyondTotal],
        ["Descriptions beyond total", health.descriptionsBeyondTotal],
        ["Statuses beyond total", health.statusesBeyondTotal],
        ["Relationships invalid range", health.relationshipsInvalidRange],
      ]
    : [];

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-white">Data Health</h2>
          <p className="text-xs text-slate-400">Coverage and integrity checks across every series.</p>
        </div>
        <button
          onClick={load}
          className="rounded-full bg-white/5 px-4 py-2 text-xs font-semibold text-slate-200 ring-1 ring-white/10 hover:bg-white/10"
        >
          Refresh
        </button>
      </div>

      {error && <p className="rounded-xl bg-rose-500/10 p-3 text-sm text-rose-300 ring-1 ring-rose-500/30">{error}</p>}
      {!health && !error && <p className="text-sm text-slate-400">Loading health metrics…</p>}

      {health && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {metrics.map(([label, value]) => (
              <div key={label} className="rounded-2xl bg-white/[0.03] p-4 ring-1 ring-white/10">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{label}</p>
                <p className={`mt-2 text-2xl font-bold ${(label === "Invalid timelines" || String(label).endsWith("beyond total") || label === "Relationships invalid range") && Number(value) > 0 ? "text-rose-300" : "text-white"}`}>
                  {value}
                </p>
              </div>
            ))}
          </div>

          <section className="rounded-2xl bg-white/[0.03] p-5 ring-1 ring-white/10">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-white">Timeline integrity</h3>
                <p className="mt-1 text-xs text-slate-400">
                  A last appearance before a character&apos;s debut is contradictory. Repair clears only that
                  unverified last-appearance value; the verified debut remains unchanged.
                </p>
              </div>
              {health.invalidTimelineCount > 0 && (
                <button
                  onClick={repairTimelines}
                  disabled={repairing}
                  className="rounded-full bg-rose-500/15 px-4 py-2 text-xs font-semibold text-rose-200 ring-1 ring-rose-500/30 hover:bg-rose-500/25 disabled:opacity-50"
                >
                  {repairing ? "Repairing…" : "Clear invalid last appearances"}
                </button>
              )}
            </div>
            {health.invalidTimelineCount === 0 ? (
              <p className="mt-4 text-sm text-emerald-300">No contradictory character timelines found.</p>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[560px] text-left text-xs">
                  <thead className="text-slate-500">
                    <tr><th className="py-2">Series</th><th>Character</th><th>Debut</th><th>Last appearance</th></tr>
                  </thead>
                  <tbody className="divide-y divide-white/5 text-slate-300">
                    {health.invalidTimelines.map((c) => (
                      <tr key={c.id}>
                        <td className="py-2 pr-4">{c.mediaTitle}</td>
                        <td className="pr-4 font-semibold text-white">{c.name}</td>
                        <td className="pr-4">Chapter {c.introducedAtChapter}</td>
                        <td className="text-rose-300">Chapter {c.lastAppearanceChapter}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {health.invalidTimelineCount > health.invalidTimelines.length && (
                  <p className="mt-3 text-xs text-slate-500">Showing the first {health.invalidTimelines.length} issues.</p>
                )}
              </div>
            )}
          </section>

          <section className="rounded-2xl bg-white/[0.03] p-5 ring-1 ring-white/10">
            <h3 className="text-sm font-bold text-white">Recently ingested series</h3>
            <ul className="mt-3 divide-y divide-white/5 text-xs">
              {health.recentlySynced.map((m) => (
                <li key={m.id} className="flex items-center justify-between gap-4 py-2.5">
                  <span className="truncate text-slate-200">{m.title}</span>
                  <span className="shrink-0 text-slate-500">{m.characters} characters · {new Date(m.createdAt).toLocaleDateString("en-US")}</span>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}
