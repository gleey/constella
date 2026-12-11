"use client";

/**
 * Character editor for the admin "Live Relations" tab.
 *
 * Lets an admin correct what AI lore wrote (debut chapter, last appearance,
 * description phases, statuses, aliases, protagonist flag) after a draft was
 * approved, without re-running the whole sync. Owns its own fetch + save.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import Image from "next/image";

interface Phase {
  text?: string;
  status?: string;
  validFrom: number;
  validUntil: number | null;
  isSensitive: boolean;
}

interface Character {
  id: string;
  name: string;
  aliases: string[];
  imageUrl: string;
  introducedAtChapter: number;
  lastAppearanceChapter: number | null;
  debutKnown: boolean;
  isProtagonist: boolean;
  descriptions: Phase[];
  statuses: Phase[];
}

const inputCls =
  "w-full bg-[#0A0B0D] ring-1 ring-white/10 rounded px-2 py-1 text-xs text-white focus:outline-none focus:ring-indigo-500/40";

export default function AdminCharacterEditor({ mediaId }: { mediaId: string }) {
  const [characters, setCharacters] = useState<Character[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Character | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/characters?mediaId=${mediaId}`);
      const data = await res.json();
      setCharacters(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, [mediaId]);

  useEffect(() => {
    let active = true;
    fetch(`/api/admin/characters?mediaId=${mediaId}`)
      .then((r) => r.json())
      .then((data) => {
        if (active) setCharacters(Array.isArray(data) ? data : []);
      })
      .catch(console.error)
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [mediaId]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? characters.filter((c) => c.name.toLowerCase().includes(q)) : characters;
  }, [characters, query]);

  const startEdit = (c: Character) => {
    setEditingId(c.id);
    setDraft({
      ...c,
      aliases: [...c.aliases],
      descriptions: c.descriptions.map((d) => ({ ...d })),
      statuses: c.statuses.map((s) => ({ ...s })),
    });
    setMessage(null);
  };

  const save = async () => {
    if (!draft) return;
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch("/api/admin/characters", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: draft.id,
          name: draft.name,
          aliases: draft.aliases,
          imageUrl: draft.imageUrl,
          introducedAtChapter: draft.introducedAtChapter,
          lastAppearanceChapter: draft.lastAppearanceChapter,
          debutKnown: draft.debutKnown,
          isProtagonist: draft.isProtagonist,
          descriptions: draft.descriptions,
          statuses: draft.statuses,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setMessage(`Karakter ${draft.name} berhasil diperbarui.`);
        setEditingId(null);
        setDraft(null);
        await load();
      } else {
        setMessage(`Gagal: ${data.error}`);
      }
    } catch (err) {
      setMessage(`Network error: ${err}`);
    } finally {
      setSaving(false);
    }
  };

  const updatePhase = (kind: "descriptions" | "statuses", idx: number, patch: Partial<Phase>) => {
    if (!draft) return;
    const next = [...draft[kind]];
    next[idx] = { ...next[idx], ...patch };
    setDraft({ ...draft, [kind]: next });
  };

  const phaseRows = (kind: "descriptions" | "statuses", label: string) => {
    if (!draft) return null;
    const rows = draft[kind];
    return (
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wide">
            {label} ({rows.length})
          </span>
          <button
            type="button"
            onClick={() =>
              setDraft({
                ...draft,
                [kind]: [
                  ...rows,
                  kind === "descriptions"
                    ? { text: "", validFrom: draft.introducedAtChapter, validUntil: null, isSensitive: true }
                    : { status: "Alive", validFrom: draft.introducedAtChapter, validUntil: null, isSensitive: true },
                ],
              })
            }
            className="px-2 py-0.5 rounded bg-white/5 hover:bg-white/10 text-slate-300 text-[11px]"
          >
            + Tambah
          </button>
        </div>
        {rows.length === 0 ? (
          <p className="text-[11px] text-slate-500">Tidak ada data.</p>
        ) : (
          rows.map((row, idx) => (
            <div key={idx} className="rounded-lg bg-[#0A0B0D] ring-1 ring-white/10 p-2 space-y-2">
              {kind === "descriptions" ? (
                <textarea
                  value={row.text ?? ""}
                  onChange={(e) => updatePhase(kind, idx, { text: e.target.value })}
                  rows={2}
                  className={inputCls}
                  placeholder="Deskripsi karakter pada rentang chapter ini"
                />
              ) : (
                <input
                  type="text"
                  value={row.status ?? ""}
                  onChange={(e) => updatePhase(kind, idx, { status: e.target.value })}
                  className={inputCls}
                  placeholder="Alive | Deceased | MIA | Imprisoned"
                />
              )}
              <div className="flex flex-wrap items-center gap-2">
                <label className="text-[11px] text-slate-500">Dari ch.</label>
                <input
                  type="number"
                  value={row.validFrom}
                  min={1}
                  onChange={(e) => updatePhase(kind, idx, { validFrom: Number(e.target.value) })}
                  className={`${inputCls} w-20`}
                />
                <label className="text-[11px] text-slate-500">Sampai</label>
                <input
                  type="number"
                  value={row.validUntil ?? ""}
                  min={1}
                  placeholder="null"
                  onChange={(e) =>
                    updatePhase(kind, idx, { validUntil: e.target.value ? Number(e.target.value) : null })
                  }
                  className={`${inputCls} w-20`}
                />
                <label className="flex items-center gap-1 text-[11px] text-slate-400 ml-2">
                  <input
                    type="checkbox"
                    checked={row.isSensitive}
                    onChange={(e) => updatePhase(kind, idx, { isSensitive: e.target.checked })}
                    className="rounded border-white/10 bg-[#0A0B0D]"
                  />
                  Spoiler
                </label>
                <button
                  type="button"
                  onClick={() =>
                    setDraft({ ...draft, [kind]: rows.filter((_, i) => i !== idx) })
                  }
                  className="ml-auto px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 text-[11px] hover:bg-rose-500/25"
                >
                  Hapus
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    );
  };

  return (
    <div className="rounded-xl bg-white/[0.03] ring-1 ring-white/10 overflow-hidden">
      <div className="p-4 border-b border-white/10 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-bold text-white text-sm">Edit Characters ({characters.length})</h3>
          <p className="text-[11px] text-slate-400 mt-0.5">
            Perbaiki debut chapter, last appearance, deskripsi, status, dan alias karakter.
          </p>
        </div>
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Cari karakter..."
          className="bg-[#0A0B0D] ring-1 ring-white/10 rounded-lg px-3 py-1.5 text-xs text-gray-200 w-48 focus:outline-none focus:ring-indigo-500/40"
        />
      </div>

      {message && (
        <div className="mx-4 mt-3 rounded-lg bg-indigo-500/10 px-3 py-2 text-[11px] text-indigo-200 ring-1 ring-indigo-500/25">
          {message}
        </div>
      )}

      {loading ? (
        <div className="p-6 text-center text-xs text-slate-400">Loading characters...</div>
      ) : filtered.length === 0 ? (
        <div className="p-6 text-center text-xs text-slate-500">No characters found.</div>
      ) : (
        <ul className="divide-y divide-[#1e293b] max-h-[80vh] overflow-y-auto">
          {filtered.map((c) => {
            const isEditing = editingId === c.id && draft?.id === c.id;
            return (
              <li key={c.id} className="p-3 hover:bg-[#1a233a]/60 transition-colors">
                <div className="flex items-center gap-3">
                  {c.imageUrl ? (
                    <Image
                      src={c.imageUrl}
                      alt={c.name}
                      width={28}
                      height={28}
                      unoptimized
                      className="w-7 h-7 rounded-full object-cover bg-gray-800 shrink-0"
                    />
                  ) : (
                    <span className="w-7 h-7 rounded-full bg-gray-800 text-[10px] flex items-center justify-center shrink-0">
                      {c.name.slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-white truncate">
                      {c.name}
                      {c.isProtagonist && (
                        <span className="ml-2 px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 text-[9px] uppercase">
                          MC
                        </span>
                      )}
                      {!c.debutKnown && (
                        <span className="ml-2 px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 text-[9px] uppercase">
                          Debut belum pasti
                        </span>
                      )}
                    </p>
                    <p className="text-[10px] text-slate-400">
                      Debut ch. {c.introducedAtChapter}
                      {c.lastAppearanceChapter ? ` · Last appearance ch. ${c.lastAppearanceChapter}` : ""}
                      {` · ${c.descriptions.length} deskripsi · ${c.statuses.length} status`}
                    </p>
                  </div>
                  {!isEditing && (
                    <button
                      onClick={() => startEdit(c)}
                      className="px-2 py-1 bg-white/10 text-slate-300 rounded text-[11px] hover:bg-[#334155] shrink-0"
                    >
                      Edit
                    </button>
                  )}
                </div>

                {isEditing && draft && (
                  <div className="mt-3 space-y-3 rounded-xl bg-black/20 ring-1 ring-white/10 p-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">Nama</label>
                        <input
                          type="text"
                          value={draft.name}
                          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                          className={inputCls}
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          Aliases (pisahkan dengan koma)
                        </label>
                        <input
                          type="text"
                          value={draft.aliases.join(", ")}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              aliases: e.target.value.split(",").map((a) => a.trim()).filter(Boolean),
                            })
                          }
                          className={inputCls}
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] text-slate-400 mb-1">Image URL</label>
                        <input
                          type="text"
                          value={draft.imageUrl}
                          onChange={(e) => setDraft({ ...draft, imageUrl: e.target.value })}
                          className={inputCls}
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">Debut Chapter</label>
                        <input
                          type="number"
                          min={1}
                          value={draft.introducedAtChapter}
                          onChange={(e) => setDraft({ ...draft, introducedAtChapter: Number(e.target.value) })}
                          className={inputCls}
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          Last Appearance Chapter (kosong = masih aktif)
                        </label>
                        <input
                          type="number"
                          min={1}
                          placeholder="null"
                          value={draft.lastAppearanceChapter ?? ""}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              lastAppearanceChapter: e.target.value ? Number(e.target.value) : null,
                            })
                          }
                          className={inputCls}
                        />
                      </div>
                      <label className="flex items-center gap-2 text-[11px] text-slate-300">
                        <input
                          type="checkbox"
                          checked={draft.debutKnown}
                          onChange={(e) => setDraft({ ...draft, debutKnown: e.target.checked })}
                          className="rounded border-white/10 bg-[#0A0B0D]"
                        />
                        Debut chapter terverifikasi (bukan estimasi)
                      </label>
                      <label className="flex items-center gap-2 text-[11px] text-slate-300">
                        <input
                          type="checkbox"
                          checked={draft.isProtagonist}
                          onChange={(e) => setDraft({ ...draft, isProtagonist: e.target.checked })}
                          className="rounded border-white/10 bg-[#0A0B0D]"
                        />
                        Protagonist (MC)
                      </label>
                    </div>

                    {phaseRows("descriptions", "Deskripsi per arc")}
                    {phaseRows("statuses", "Status per arc")}

                    <div className="flex items-center justify-end gap-2 pt-1">
                      <button
                        onClick={save}
                        disabled={saving}
                        className="px-3 py-1.5 bg-emerald-500/20 text-emerald-300 rounded-lg text-[11px] font-semibold hover:bg-emerald-500/30 disabled:opacity-50"
                      >
                        {saving ? "Saving..." : "Save Changes"}
                      </button>
                      <button
                        onClick={() => {
                          setEditingId(null);
                          setDraft(null);
                        }}
                        className="px-3 py-1.5 bg-white/10 text-slate-400 rounded-lg text-[11px] hover:text-white"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
