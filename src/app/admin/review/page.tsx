"use client";

import { useState, useEffect, useCallback } from "react";

interface Draft {
  id: string;
  mediaId: string;
  characterName: string;
  status: string;
  unresolvedNames: string[];
  parsedJson: ParsedCharacter;
  reviewedAt: string | null;
  createdAt: string;
  media?: {
    id: string;
    title: string;
    type?: string;
    totalChapters?: number;
  };
}

interface ParsedCharacter {
  introducedAtChapter: number;
  descriptions: { text: string; validFrom: number; validUntil: number | null; isSensitive: boolean }[];
  statuses: { status: string; validFrom: number; validUntil: number | null; isSensitive: boolean }[];
  relationships: { targetName: string; relationType: string; validFrom: number; validUntil: number | null; isSensitive: boolean }[];
  factions: { factionName: string; validFrom: number; validUntil: number | null; isSensitive: boolean }[];
}

interface CharacterOption {
  id: string;
  name: string;
}

export default function ReviewPage() {
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [selected, setSelected] = useState<Draft | null>(null);
  const [editedJson, setEditedJson] = useState<ParsedCharacter | null>(null);
  const [characters, setCharacters] = useState<CharacterOption[]>([]);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [filterStatus, setFilterStatus] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [bulkRunning, setBulkRunning] = useState(false);

  const selectDraft = useCallback(async (draft: Draft) => {
    setSelected(draft);
    setEditedJson(draft.parsedJson);
    setMessage("");
    // Load characters for name resolution
    const res = await fetch(`/api/admin/characters?mediaId=${draft.mediaId}`);
    if (res.ok) setCharacters(await res.json());
  }, []);

  const loadDrafts = useCallback(async () => {
    const params = filterStatus ? `?status=${filterStatus}` : "";
    const res = await fetch(`/api/admin/drafts${params}`);
    if (!res.ok) {
      setDrafts([]);
      setMessage(res.status === 401 ? "Sesi admin berakhir. Silakan login ulang." : "Gagal memuat draft.");
      return;
    }
    const data = await res.json();
    setDrafts(Array.isArray(data) ? data : []);
  }, [filterStatus]);

  useEffect(() => {
    let active = true;
    const params = filterStatus ? `?status=${filterStatus}` : "";
    const targetDraftId =
      typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("draftId") : null;
    fetch(`/api/admin/drafts${params}`)
      .then(async (res) => {
        if (!active) return;
        if (!res.ok) {
          setDrafts([]);
          setMessage(res.status === 401 ? "Sesi admin berakhir. Silakan login ulang." : "Gagal memuat draft.");
          return;
        }
        const data = await res.json();
        const list: Draft[] = Array.isArray(data) ? data : [];
        if (active) {
          setDrafts(list);
          if (targetDraftId) {
            const found = list.find((d) => d.id === targetDraftId);
            if (found) selectDraft(found);
          }
        }
      })
      .catch(() => {
        if (active) setMessage("Gagal memuat draft.");
      });
    return () => {
      active = false;
    };
  }, [filterStatus, selectDraft]);

  async function saveParsedJson() {
    if (!selected || !editedJson) return;
    setSaving(true);
    const res = await fetch(`/api/admin/drafts/${selected.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ parsedJson: editedJson }),
    });
    if (res.ok) {
      setMessage("Saved");
      const updated = await res.json();
      setSelected(updated);
      loadDrafts();
    } else {
      const data = await res.json();
      setMessage(`Error: ${data.error}`);
    }
    setSaving(false);
  }

  async function handleResolve(name: string, action: "map" | "create" | "discard", characterId?: string) {
    if (!selected) return;
    setSaving(true);

    const resolution: Record<string, unknown> = { name, action };
    if (action === "map" && characterId) {
      resolution.characterId = characterId;
    }
    if (action === "create") {
      resolution.newCharacter = {
        name,
        imageUrl: "",
        introducedAtChapter: editedJson?.introducedAtChapter ?? 1,
      };
    }

    const res = await fetch(`/api/admin/drafts/${selected.id}/resolve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ resolutions: [resolution] }),
    });

    if (res.ok) {
      const updated = await res.json();
      setSelected(updated);
      setEditedJson(updated.parsedJson);
      setMessage(`Resolved "${name}"`);
      loadDrafts();
    } else {
      const data = await res.json();
      setMessage(`Error: ${data.error}`);
    }
    setSaving(false);
  }

  async function handleApprove() {
    if (!selected) return;
    setSaving(true);
    const res = await fetch(`/api/admin/drafts/${selected.id}/approve`, { method: "POST" });
    if (res.ok) {
      setMessage("Approved! Data moved to active tables.");
      setSelected(null);
      loadDrafts();
    } else {
      const data = await res.json();
      setMessage(`Error: ${data.error}`);
    }
    setSaving(false);
  }

  async function handleReject() {
    if (!selected) return;
    setSaving(true);
    const res = await fetch(`/api/admin/drafts/${selected.id}/reject`, { method: "POST" });
    if (res.ok) {
      setMessage("Draft rejected.");
      setSelected(null);
      loadDrafts();
    } else {
      const data = await res.json();
      setMessage(`Error: ${data.error}`);
    }
    setSaving(false);
  }

  async function handleDiscardAllUnresolved() {
    if (!selected || selected.unresolvedNames.length === 0) return;
    if (!confirm(`Discard ${selected.unresolvedNames.length} unresolved name(s)?\n\nRelasi/faksi yang merujuk ke nama-nama ini akan dibuang dari draft, lalu draft bisa langsung di-approve.`)) {
      return;
    }
    setSaving(true);
    const res = await fetch(`/api/admin/drafts/${selected.id}/resolve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        resolutions: selected.unresolvedNames.map((name) => ({ name, action: "discard" })),
      }),
    });
    if (res.ok) {
      const updated = await res.json();
      setSelected(updated);
      setEditedJson(updated.parsedJson);
      setMessage("All unresolved names discarded. Draft siap di-approve.");
      loadDrafts();
    } else {
      const data = await res.json();
      setMessage(`Error: ${data.error}`);
    }
    setSaving(false);
  }

  async function handleBulk(mode: "ai-approve" | "skip-all") {
    const promptText =
      mode === "ai-approve"
        ? `Approve SEMUA draft yang sedang tampil di list (${filteredDrafts.length}) dengan FULL CONTROL ke AI?\n\n- PENDING → langsung approve.\n- UNRESOLVED → AI mencoba mapping ulang nama; yang tetap gagal dibuang, sisanya di-approve.\n\nLanjutkan?`
        : `Skip SEMUA draft yang sedang tampil di list (${filteredDrafts.length})?\n\nSemua akan ditandai REJECTED tanpa menulis ke graph. Lanjutkan?`;
    if (!confirm(promptText)) return;
    setBulkRunning(true);
    setMessage("");
    try {
      const res = await fetch("/api/admin/drafts/bulk-review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: mode === "ai-approve" ? "approve" : "reject",
          resolveUnresolved: mode === "ai-approve",
          statuses: filterStatus ? [filterStatus] : ["PENDING", "UNRESOLVED"],
          limit: 500,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage(`Error: ${data.error ?? `HTTP ${res.status}`}`);
      } else {
        setMessage(
          `Bulk selesai: ${data.approved ?? 0} approved (${data.autoResolved ?? 0} AI auto-resolve), ${data.rejected ?? 0} skipped, ${data.failed?.length ?? 0} gagal dari ${data.matched ?? 0} draft.`,
        );
        setSelected(null);
      }
      loadDrafts();
    } catch (err) {
      setMessage(`Error: ${err}`);
    }
    setBulkRunning(false);
  }

  // --- Edit helpers ---
  function updateField<K extends keyof ParsedCharacter>(
    section: K,
    index: number,
    field: string,
    value: unknown,
  ) {
    if (!editedJson) return;
    const arr = [...(editedJson[section] as Record<string, unknown>[])];
    arr[index] = { ...arr[index], [field]: value };
    setEditedJson({ ...editedJson, [section]: arr });
  }

  const filteredDrafts = drafts.filter((d) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      d.characterName.toLowerCase().includes(q) ||
      (d.media?.title ?? "").toLowerCase().includes(q)
    );
  });
  const pendingDraftCount = filteredDrafts.filter((d) => !d.reviewedAt && d.status !== "APPROVED" && d.status !== "REJECTED").length;

  const statusChipStyle = (s: string) =>
    s === "APPROVED"
      ? "bg-emerald-500/10 text-emerald-300 ring-emerald-500/30"
      : s === "UNRESOLVED"
      ? "bg-amber-500/10 text-amber-300 ring-amber-500/30"
      : s === "REJECTED"
      ? "bg-rose-500/10 text-rose-300 ring-rose-500/30"
      : "bg-sky-500/10 text-sky-300 ring-sky-500/30";

  return (
    <div className="max-w-7xl mx-auto p-6 text-slate-200">
      <div className="flex items-start justify-between gap-4 flex-wrap mb-6">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-400 mb-1">
            <a
              href={typeof window !== "undefined" ? `/${window.location.pathname.split("/").filter(Boolean)[0] || "admin"}` : "/admin"}
              className="hover:text-white transition-colors"
            >
              ← Admin Dashboard
            </a>
          </div>
          <h1 className="text-2xl font-bold text-white">Review Drafts</h1>
          <p className="text-xs text-slate-400 mt-1">
            {filteredDrafts.length} draft{filteredDrafts.length === 1 ? "" : "s"} tampil
            {filterStatus ? ` · status ${filterStatus}` : " · semua status"}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={bulkRunning || pendingDraftCount === 0}
            onClick={() => handleBulk("ai-approve")}
            className="px-3.5 py-1.5 rounded-full bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 ring-1 ring-emerald-500/30 text-xs font-semibold transition-colors disabled:opacity-40 cursor-pointer"
          >
            {bulkRunning ? "Processing..." : `AI Approve All (${pendingDraftCount})`}
          </button>
          <button
            type="button"
            disabled={bulkRunning || pendingDraftCount === 0}
            onClick={() => handleBulk("skip-all")}
            className="px-3.5 py-1.5 rounded-full bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 ring-1 ring-rose-500/30 text-xs font-semibold transition-colors disabled:opacity-40 cursor-pointer"
          >
            Skip All
          </button>
        </div>
      </div>

      {message && (
        <div className={`p-3 mb-4 rounded-xl ring-1 text-xs font-medium ${message.startsWith("Error") ? "bg-rose-500/10 ring-rose-500/30 text-rose-300" : "bg-emerald-500/10 ring-emerald-500/30 text-emerald-300"}`}>
          {message}
        </div>
      )}

      <div className="flex gap-6">
        {/* Draft list */}
        <div className="w-80 shrink-0">
          <div className="mb-3 space-y-2">
            <div className="relative flex items-center h-10 px-3.5 rounded-xl bg-[#0f172a]/95 border border-indigo-500/40 ring-1 ring-white/10">
              <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.8} className="w-4 h-4 text-indigo-400 shrink-0 mr-2.5 pointer-events-none" aria-hidden>
                <circle cx="9" cy="9" r="6" />
                <path d="m14 14 3.5 3.5" strokeLinecap="round" />
              </svg>
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter series / karakter..."
                className="w-full bg-transparent text-sm text-white placeholder-slate-500 focus:outline-none"
              />
            </div>
            <div className="flex items-center gap-1.5 flex-wrap">
              {[
                { value: "", label: "All" },
                { value: "PENDING", label: "Pending" },
                { value: "UNRESOLVED", label: "Unresolved" },
                { value: "APPROVED", label: "Approved" },
                { value: "REJECTED", label: "Rejected" },
              ].map((opt) => (
                <button
                  key={opt.label}
                  type="button"
                  onClick={() => setFilterStatus(opt.value)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-semibold transition-colors cursor-pointer ${
                    filterStatus === opt.value
                      ? "bg-indigo-500/20 text-[#a5b4fc] ring-1 ring-indigo-500/40"
                      : "bg-white/5 text-slate-400 ring-1 ring-white/10 hover:bg-white/10 hover:text-slate-200"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
          <ul className="rounded-xl bg-white/[0.02] ring-1 ring-white/10 divide-y divide-white/5 overflow-hidden max-h-[70vh] overflow-y-auto">
            {filteredDrafts.map((d) => (
              <li key={d.id}>
                <button
                  type="button"
                  onClick={() => selectDraft(d)}
                  className={`w-full text-left px-3.5 py-2.5 transition-colors cursor-pointer ${
                    selected?.id === d.id ? "bg-indigo-500/15" : "hover:bg-white/[0.04]"
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-sm text-white truncate flex-1">{d.characterName}</span>
                    <span className={`px-2 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-wider ring-1 shrink-0 ${statusChipStyle(d.status)}`}>
                      {d.status}
                    </span>
                  </div>
                  {d.media?.title && (
                    <div className="text-[11px] text-slate-400 truncate mt-0.5">{d.media.title}</div>
                  )}
                  <div className="text-[10px] text-slate-500 mt-0.5">
                    {d.parsedJson?.descriptions?.length ?? 0} desc · {d.parsedJson?.relationships?.length ?? 0} rel
                    {d.unresolvedNames.length > 0 && (
                      <span className="text-amber-400/90"> · {d.unresolvedNames.length} unresolved</span>
                    )}
                  </div>
                </button>
              </li>
            ))}
            {filteredDrafts.length === 0 && (
              <li className="p-6 text-center text-xs text-slate-500">Tidak ada draft yang cocok.</li>
            )}
          </ul>
        </div>

        {/* Detail panel */}
        {selected && editedJson && (
          <div className="flex-1 space-y-6">
            <div className="flex items-start justify-between gap-4 flex-wrap">
              <div className="min-w-0">
                <h2 className="text-xl font-bold text-white">{selected.characterName}</h2>
                {selected.media?.title && (
                  <p className="text-xs text-slate-400 mt-0.5">
                    {selected.media.title} · {selected.media.type ?? "MANGA"} · {selected.media.totalChapters} ch
                  </p>
                )}
              </div>
              <div className="flex gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={saveParsedJson}
                  disabled={saving || !!selected.reviewedAt}
                  className="px-3.5 py-1.5 rounded-full bg-white/5 hover:bg-white/10 text-slate-200 ring-1 ring-white/10 text-xs font-semibold transition-colors disabled:opacity-40 cursor-pointer"
                >
                  Save Edits
                </button>
                <button
                  type="button"
                  onClick={handleApprove}
                  disabled={saving || !!selected.reviewedAt || selected.unresolvedNames.length > 0}
                  className="px-3.5 py-1.5 rounded-full bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 ring-1 ring-emerald-500/30 text-xs font-semibold transition-colors disabled:opacity-40 cursor-pointer"
                  title={selected.unresolvedNames.length > 0 ? "Resolve semua nama dulu (atau Discard All)" : ""}
                >
                  Approve
                </button>
                <button
                  type="button"
                  onClick={handleReject}
                  disabled={saving || !!selected.reviewedAt}
                  className="px-3.5 py-1.5 rounded-full bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 ring-1 ring-rose-500/30 text-xs font-semibold transition-colors disabled:opacity-40 cursor-pointer"
                >
                  Reject
                </button>
              </div>
            </div>

            {/* Unresolved Names */}
            {selected.unresolvedNames.length > 0 && (
              <div className="p-4 rounded-xl bg-amber-500/10 ring-1 ring-amber-500/30 space-y-3">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <h3 className="font-semibold text-amber-300 text-sm">
                    Unresolved Names ({selected.unresolvedNames.length})
                  </h3>
                  <button
                    type="button"
                    onClick={handleDiscardAllUnresolved}
                    disabled={saving || !!selected.reviewedAt}
                    className="px-3 py-1 rounded-full bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 ring-1 ring-amber-500/40 text-[11px] font-semibold transition-colors disabled:opacity-40 cursor-pointer"
                  >
                    Discard All ({selected.unresolvedNames.length})
                  </button>
                </div>
                {selected.unresolvedNames.map((name) => (
                  <div key={name} className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      title="Klik untuk discard nama ini"
                      onClick={() => handleResolve(name, "discard")}
                      disabled={saving || !!selected.reviewedAt}
                      className="group inline-flex items-center gap-1.5 font-mono text-xs px-2.5 py-1 rounded-full bg-amber-500/15 text-amber-200 ring-1 ring-amber-500/40 hover:bg-rose-500/20 hover:text-rose-200 hover:ring-rose-500/40 transition-colors disabled:opacity-40 cursor-pointer"
                    >
                      {name}
                      <span className="text-amber-400/60 group-hover:text-rose-300" aria-hidden>×</span>
                    </button>
                    <select
                      onChange={(e) => {
                        if (e.target.value === "__create__") handleResolve(name, "create");
                        else if (e.target.value === "__discard__") handleResolve(name, "discard");
                        else if (e.target.value) handleResolve(name, "map", e.target.value);
                      }}
                      className="border rounded-lg px-2 py-1 bg-gray-900 text-white border-gray-700 text-xs"
                      defaultValue=""
                    >
                      <option value="" disabled>Action...</option>
                      {characters.map((c) => (
                        <option key={c.id} value={c.id}>Map to: {c.name}</option>
                      ))}
                      <option value="__create__">Create new character</option>
                      <option value="__discard__">Discard entries</option>
                    </select>
                  </div>
                ))}
              </div>
            )}

            {/* Introduced at chapter */}
            <label className="block">
              <span className="text-sm text-gray-400">Introduced at Chapter</span>
              <input
                type="number"
                value={editedJson.introducedAtChapter}
                onChange={(e) => setEditedJson({ ...editedJson, introducedAtChapter: Number(e.target.value) })}
                className="mt-1 w-32 border rounded px-3 py-1 bg-gray-900 text-white border-gray-700"
                disabled={!!selected.reviewedAt}
              />
            </label>

            {/* Descriptions */}
            <Section title="Descriptions">
              {editedJson.descriptions.map((d, i) => (
                <TemporalRow key={i} disabled={!!selected.reviewedAt}>
                  <textarea
                    value={d.text}
                    onChange={(e) => updateField("descriptions", i, "text", e.target.value)}
                    className="w-full border rounded px-2 py-1 bg-gray-900 text-white border-gray-700 text-sm"
                    rows={2}
                    disabled={!!selected.reviewedAt}
                  />
                  <ChapterInputs
                    validFrom={d.validFrom}
                    validUntil={d.validUntil}
                    onChangeFrom={(v) => updateField("descriptions", i, "validFrom", v)}
                    onChangeUntil={(v) => updateField("descriptions", i, "validUntil", v)}
                    disabled={!!selected.reviewedAt}
                  />
                  <SensitiveToggle
                    value={d.isSensitive}
                    onChange={(v) => updateField("descriptions", i, "isSensitive", v)}
                    disabled={!!selected.reviewedAt}
                  />
                </TemporalRow>
              ))}
            </Section>

            {/* Statuses */}
            <Section title="Statuses">
              {editedJson.statuses.map((s, i) => (
                <TemporalRow key={i} disabled={!!selected.reviewedAt}>
                  <input
                    value={s.status}
                    onChange={(e) => updateField("statuses", i, "status", e.target.value)}
                    className="w-40 border rounded px-2 py-1 bg-gray-900 text-white border-gray-700 text-sm"
                    disabled={!!selected.reviewedAt}
                  />
                  <ChapterInputs
                    validFrom={s.validFrom}
                    validUntil={s.validUntil}
                    onChangeFrom={(v) => updateField("statuses", i, "validFrom", v)}
                    onChangeUntil={(v) => updateField("statuses", i, "validUntil", v)}
                    disabled={!!selected.reviewedAt}
                  />
                  <SensitiveToggle
                    value={s.isSensitive}
                    onChange={(v) => updateField("statuses", i, "isSensitive", v)}
                    disabled={!!selected.reviewedAt}
                  />
                </TemporalRow>
              ))}
            </Section>

            {/* Relationships */}
            <Section title="Relationships">
              {editedJson.relationships.map((r, i) => (
                <TemporalRow key={i} disabled={!!selected.reviewedAt}>
                  <span className="text-sm font-mono">{r.targetName}</span>
                  <input
                    value={r.relationType}
                    onChange={(e) => updateField("relationships", i, "relationType", e.target.value)}
                    className="w-32 border rounded px-2 py-1 bg-gray-900 text-white border-gray-700 text-sm"
                    disabled={!!selected.reviewedAt}
                  />
                  <ChapterInputs
                    validFrom={r.validFrom}
                    validUntil={r.validUntil}
                    onChangeFrom={(v) => updateField("relationships", i, "validFrom", v)}
                    onChangeUntil={(v) => updateField("relationships", i, "validUntil", v)}
                    disabled={!!selected.reviewedAt}
                  />
                  <SensitiveToggle
                    value={r.isSensitive}
                    onChange={(v) => updateField("relationships", i, "isSensitive", v)}
                    disabled={!!selected.reviewedAt}
                  />
                </TemporalRow>
              ))}
            </Section>

            {/* Factions */}
            <Section title="Factions">
              {editedJson.factions.map((f, i) => (
                <TemporalRow key={i} disabled={!!selected.reviewedAt}>
                  <span className="text-sm font-mono">{f.factionName}</span>
                  <ChapterInputs
                    validFrom={f.validFrom}
                    validUntil={f.validUntil}
                    onChangeFrom={(v) => updateField("factions", i, "validFrom", v)}
                    onChangeUntil={(v) => updateField("factions", i, "validUntil", v)}
                    disabled={!!selected.reviewedAt}
                  />
                  <SensitiveToggle
                    value={f.isSensitive}
                    onChange={(v) => updateField("factions", i, "isSensitive", v)}
                    disabled={!!selected.reviewedAt}
                  />
                </TemporalRow>
              ))}
            </Section>
          </div>
        )}
      </div>
    </div>
  );
}

// --- Sub-components ---

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl bg-white/[0.02] ring-1 ring-white/10 p-4">
      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-3">{title}</h3>
      <div className="space-y-2">{children}</div>
    </div>
  );
}

function TemporalRow({ children, disabled }: { children: React.ReactNode; disabled: boolean }) {
  return (
    <div className={`flex flex-wrap items-center gap-2 p-2.5 rounded-lg bg-white/[0.02] ring-1 ring-white/10 ${disabled ? "opacity-60" : ""}`}>
      {children}
    </div>
  );
}

function ChapterInputs({
  validFrom,
  validUntil,
  onChangeFrom,
  onChangeUntil,
  disabled,
}: {
  validFrom: number;
  validUntil: number | null;
  onChangeFrom: (v: number) => void;
  onChangeUntil: (v: number | null) => void;
  disabled: boolean;
}) {
  return (
    <div className="flex items-center gap-1 text-sm">
      <span className="text-gray-500">ch</span>
      <input
        type="number"
        value={validFrom}
        onChange={(e) => onChangeFrom(Number(e.target.value))}
        className="w-16 border rounded px-1 py-0.5 bg-gray-900 text-white border-gray-700"
        disabled={disabled}
      />
      <span className="text-gray-500">-</span>
      <input
        type="number"
        value={validUntil ?? ""}
        onChange={(e) => onChangeUntil(e.target.value ? Number(e.target.value) : null)}
        placeholder="null"
        className="w-16 border rounded px-1 py-0.5 bg-gray-900 text-white border-gray-700"
        disabled={disabled}
      />
    </div>
  );
}

function SensitiveToggle({
  value,
  onChange,
  disabled,
}: {
  value: boolean;
  onChange: (v: boolean) => void;
  disabled: boolean;
}) {
  return (
    <button
      onClick={() => !disabled && onChange(!value)}
      className={`px-2 py-0.5 rounded text-xs font-medium ${
        value ? "bg-red-900/50 text-red-300 border border-red-700" : "bg-gray-700 text-gray-300 border border-gray-600"
      }`}
      disabled={disabled}
    >
      {value ? "Sensitive" : "Public"}
    </button>
  );
}
