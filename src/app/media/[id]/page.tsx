"use client";

import { useEffect, useRef, useState, use } from "react";
import Link from "next/link";
import Image from "next/image";
import GraphCanvas from "@/components/GraphCanvas";
import ChapterSlider from "@/components/ChapterSlider";
import CharacterSearch from "@/components/CharacterSearch";
import FloatingPanel from "@/components/FloatingPanel";
import type { GraphResponse, GraphNode } from "@/lib/types";
import { RELATION_CATEGORIES } from "@/lib/relations";

interface MediaHeader {
  id: string;
  title: string;
  type: string;
  coverImage: string;
  totalChapters: number;
  chapterNumberingSource: string;
  relations: MediaRelation[];
}

interface MediaRelation {
  anilistId: number;
  title: string;
  coverImage: string;
  relationType: "PREQUEL" | "SEQUEL";
  /** local media id when the related series is already ingested, else null */
  mediaId: string | null;
}

/** Plain-language labels for the internal chapter-numbering codes. */
const NUMBERING_LABELS: Record<string, string> = {
  anilist: "AniList",
  official_en: "Official English",
  raw_kr: "Raw Korean",
  raw_jp: "Raw Japanese",
  scanlation: "Scanlation",
};

export default function MediaGraphPage({ params }: { params: Promise<{ id: string }> }) {
  const resolvedParams = use(params);
  const mediaId = resolvedParams.id;

  const [media, setMedia] = useState<MediaHeader | null>(null);
  const [notFoundError, setNotFoundError] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [chapter, setChapter] = useState(1);
  // Honour ?chapter=N once, on mount — lets screenshots/links open a specific chapter.
  const initialChapterApplied = useRef(false);
  useEffect(() => {
    if (initialChapterApplied.current) return;
    initialChapterApplied.current = true;
    const q = Number(new URLSearchParams(window.location.search).get("chapter"));
    if (Number.isFinite(q) && q >= 1) setChapter(Math.floor(q));
  }, []);
  const [data, setData] = useState<GraphResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [focusNodeId, setFocusNodeId] = useState<string | null>(null);
  const graphCacheRef = useRef<Map<number, GraphResponse>>(new Map());

  // Reset client cache when navigating between series
  useEffect(() => {
    graphCacheRef.current.clear();
  }, [mediaId]);

  // Fetch media details
  useEffect(() => {
    const controller = new AbortController();
    async function loadMedia() {
      setNotFoundError(false);
      setLoadError(false);
      try {
        const res = await fetch(`/api/media/${mediaId}`, { signal: controller.signal });
        if (res.status === 404) {
          setNotFoundError(true);
          return;
        }
        if (!res.ok) {
          setLoadError(true);
          return;
        }
        const found: MediaHeader = await res.json();
        setMedia(found);
        setChapter((c) => Math.min(found.totalChapters, Math.max(1, c)));
      } catch (e) {
        if ((e as { name?: string })?.name === "AbortError") return;
        console.error("Failed to load media info", e);
        setLoadError(true);
      }
    }
    loadMedia();
    return () => controller.abort();
  }, [mediaId]);

  // Fetch graph data on chapter change (with client cache + AbortController)
  useEffect(() => {
    const cached = graphCacheRef.current.get(chapter);
    if (cached) {
      setData(cached);
      setLoading(false);
      setLoadError(false);
      setSelectedNodeId((prev) => (prev && !cached.nodes.some((n) => n.id === prev) ? null : prev));
      return;
    }

    const controller = new AbortController();
    async function fetchGraph() {
      setLoading(true);
      setLoadError(false);
      try {
        const res = await fetch(`/api/media/${mediaId}/graph?chapter=${chapter}`, {
          signal: controller.signal,
        });
        if (res.status === 404) {
          setNotFoundError(true);
          return;
        }
        if (!res.ok) throw new Error("Failed to load graph");
        const json: GraphResponse = await res.json();
        graphCacheRef.current.set(chapter, json);
        setData(json);
        setSelectedNodeId((prev) => (prev && !json.nodes.some((n) => n.id === prev) ? null : prev));
      } catch (err) {
        if ((err as { name?: string })?.name === "AbortError") return;
        console.error("Graph fetch error:", err);
        setLoadError(true);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    fetchGraph();
    return () => controller.abort();
  }, [mediaId, chapter]);

  // Keyboard navigation for chapters
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) {
        return;
      }
      if (e.key === "ArrowLeft" && chapter > 1) {
        setChapter((c) => Math.max(1, c - 1));
      } else if (e.key === "ArrowRight" && media && chapter < media.totalChapters) {
        setChapter((c) => Math.min(media.totalChapters, c + 1));
      } else if (e.key === "Escape") {
        setSelectedNodeId(null);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [chapter, media]);

  const selectedNode: GraphNode | null =
    data?.nodes.find((n) => n.id === selectedNodeId) ?? null;

  const handleSelectCharacterFromSearch = (characterId: string) => {
    setSelectedNodeId(characterId);
    setFocusNodeId(characterId);
  };

  const handleFocusRelated = (partnerId: string) => {
    setSelectedNodeId(partnerId);
    setFocusNodeId(partnerId);
  };

  return (
    <div className="relative w-full h-[calc(100dvh-3.5rem)] sm:h-[calc(100vh-4rem)] bg-[#0b0f19] overflow-hidden flex flex-col">
      {/* Top header / control bar.
          Mobile: baris 1 = judul + pencarian, baris 2 = slider selebar layar.
          Desktop: satu baris, slider di tengah. */}
      <header className="border-b border-white/5 bg-[#0b0f19]/80 backdrop-blur-xl px-3 sm:px-4 py-2 sm:py-0 sm:h-16 grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 sm:gap-4 shrink-0 z-30">
        {/* Left: back & media info */}
        <div className="col-start-1 row-start-1 flex items-center gap-2 sm:gap-3 min-w-0">
          <Link
            href="/#catalog"
            className="w-9 h-9 rounded-full bg-white/5 hover:bg-white/10 ring-1 ring-white/10 hover:ring-indigo-500/50 flex items-center justify-center text-slate-300 hover:text-white transition-colors shrink-0"
            title="Back to Catalog"
            aria-label="Back to catalog"
          >
            <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={2} className="w-4 h-4">
              <path d="M12 4l-6 6 6 6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </Link>

          {media && (
            <div className="flex items-center gap-3 min-w-0">
              <div className="relative w-9 h-11 rounded-lg overflow-hidden ring-1 ring-white/10 shadow-lg shadow-black/30 shrink-0 hidden sm:block">
                <Image
                  src={media.coverImage}
                  alt={media.title}
                  fill
                  className="object-cover"
                  unoptimized
                />
              </div>
              <div className="min-w-0">
                <h1 className="text-sm sm:text-base font-bold text-white tracking-tight truncate">
                  {media.title}
                </h1>
                <div className="flex items-center gap-2 text-[11px] text-slate-400">
                  <span className="px-1.5 py-0.5 rounded-md bg-indigo-500/10 text-[#a5b4fc] ring-1 ring-indigo-500/30 text-[10px] font-bold uppercase tracking-wide">
                    {media.type}
                  </span>
                  <span className="truncate">
                    Chapters: {NUMBERING_LABELS[media.chapterNumberingSource] ?? media.chapterNumberingSource}
                  </span>
                </div>
                {media.relations.length > 0 && (
                  <div className="flex items-center gap-2 mt-0.5 text-[10px] text-slate-400 min-w-0">
                    {media.relations.map((r) => {
                      return r.mediaId ? (
                        <Link
                          key={r.anilistId}
                          href={`/media/${r.mediaId}`}
                          className="inline-flex items-center gap-1 rounded-md bg-white/5 px-1.5 py-0.5 ring-1 ring-white/10 hover:bg-white/10 hover:text-white transition-colors truncate max-w-full"
                        >
                          <span className="text-indigo-300 font-semibold shrink-0">
                            {r.relationType === "PREQUEL" ? "Prequel" : "Sequel"}
                          </span>
                          <span className="truncate">{r.title}</span>
                        </Link>
                      ) : (
                        <span
                          key={r.anilistId}
                          title="Seri terkait belum ada di katalog"
                          className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 opacity-50 truncate max-w-full"
                        >
                          <span className="font-semibold shrink-0">
                            {r.relationType === "PREQUEL" ? "Prequel" : "Sequel"}
                          </span>
                          <span className="truncate">{r.title}</span>
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Chapter slider */}
        <div className="col-span-2 col-start-1 row-start-2 sm:col-span-1 sm:col-start-2 sm:row-start-1 justify-self-stretch sm:justify-self-center flex items-center gap-2 min-w-0">
          {media && (
            <ChapterSlider
              currentChapter={chapter}
              totalChapters={media.totalChapters}
              onChange={setChapter}
              disabled={loading}
            />
          )}
        </div>

        {/* Character search */}
        <div className="col-start-2 row-start-1 sm:col-start-3 justify-self-end flex items-center gap-2">
          {data && (
            <CharacterSearch
              nodes={data.nodes}
              factions={data.factions}
              onSelectCharacter={handleSelectCharacterFromSearch}
            />
          )}
        </div>
      </header>

      {/* Main graph viewport */}
      <main className="relative flex-1 w-full h-full overflow-hidden p-3 bg-[#0b0f19] aurora">
        {notFoundError && (
          <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-[#0b0f19]/90 text-slate-300 px-4 text-center">
            <p className="text-lg font-bold text-white">Seri tidak ditemukan</p>
            <p className="text-xs text-slate-400 mt-1 max-w-sm">
              ID seri tidak valid atau sudah dihapus dari katalog.
            </p>
            <Link
              href="/#catalog"
              className="mt-4 px-4 py-2 rounded-full bg-indigo-500/20 hover:bg-indigo-500/30 text-indigo-300 text-xs font-semibold ring-1 ring-indigo-500/40 transition-colors"
            >
              Kembali ke Katalog
            </Link>
          </div>
        )}

        {!notFoundError && loadError && !data && (
          <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-[#0b0f19]/90 text-slate-300 px-4 text-center">
            <p className="text-lg font-bold text-white">Gagal memuat peta karakter</p>
            <p className="text-xs text-slate-400 mt-1 max-w-sm">
              Koneksi ke server terganggu. Coba muat ulang halaman atau kembali ke katalog.
            </p>
            <div className="mt-4 flex items-center gap-2">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-4 py-2 rounded-full bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition-colors cursor-pointer"
              >
                Muat Ulang
              </button>
              <Link
                href="/#catalog"
                className="px-4 py-2 rounded-full bg-white/5 hover:bg-white/10 text-slate-300 text-xs font-semibold ring-1 ring-white/10 transition-colors"
              >
                Kembali ke Katalog
              </Link>
            </div>
          </div>
        )}

        {!notFoundError && !loadError && loading && !data && (
          <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-[#0b0f19]/80 backdrop-blur-sm text-slate-300">
            <div className="w-12 h-12 border-4 border-white/10 border-t-indigo-400 rounded-full animate-spin mb-4" />
            <p className="text-sm font-semibold tracking-wide">
              Loading character map…
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Chapter {chapter}
            </p>
          </div>
        )}

        {data && (
          <>
            <GraphCanvas
              data={data}
              onNodeClick={(id) => {
                setSelectedNodeId(id);
                setFocusNodeId(id);
              }}
              selectedNodeId={selectedNodeId}
              focusNodeId={focusNodeId}
            />

            {/* Legends: faction colours, debut-unknown marker, relation categories.
                Satu kolom kiri-atas supaya tidak bertabrakan dengan panel kanan;
                di mobile rail faksi bisa digeser horizontal. */}
            <div className="absolute top-3 left-3 sm:top-6 sm:left-6 z-20 flex flex-col items-start gap-1.5 max-w-[calc(100%-1.5rem)] sm:max-w-[min(65%,44rem)] pointer-events-none">
              {data.factions.length > 0 && (
                <div className="pointer-events-auto flex items-center gap-2 sm:gap-3 bg-[#0d1322]/90 backdrop-blur-xl px-2.5 sm:px-3.5 py-1.5 sm:py-2 rounded-xl sm:rounded-full ring-1 ring-white/10 shadow-lg shadow-black/30 overflow-x-auto no-scrollbar max-w-full">
                  <span className="text-[9px] sm:text-[10px] uppercase tracking-wider font-bold text-slate-400 shrink-0">
                    Faction:
                  </span>
                  <div className="flex items-center gap-2 sm:gap-2.5">
                    {data.factions.map((f) => (
                      <div
                        key={f.id}
                        className="flex items-center gap-1.5 text-[11px] sm:text-xs text-slate-300 shrink-0"
                      >
                        <span
                          className="w-2.5 h-2.5 rounded-full ring-1 ring-white/20"
                          style={{ backgroundColor: f.colorHex || "#818cf8" }}
                        />
                        <span>{f.name}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-1.5">
                {data.nodes.some((n) => n.debutKnown === false) && (
                  <span className="pointer-events-auto flex items-center gap-1.5 bg-[#0d1322]/90 backdrop-blur-xl px-2.5 py-1 rounded-full ring-1 ring-white/10 shadow-lg shadow-black/30">
                    <span className="w-2.5 h-2.5 rounded-full border-2 border-dashed border-slate-400" />
                    <span className="text-[9px] sm:text-[10px] uppercase tracking-wider font-bold text-slate-400">
                      Debut unknown
                    </span>
                  </span>
                )}
                {data.edges.length > 0 &&
                  RELATION_CATEGORIES.map((c) => (
                    <span
                      key={c.id}
                      className="pointer-events-auto flex items-center gap-1.5 bg-[#0d1322]/90 backdrop-blur-xl px-2.5 py-1 rounded-full ring-1 ring-white/10 shadow-lg shadow-black/30"
                    >
                      <span className="w-3.5 h-0.5 rounded-full" style={{ backgroundColor: c.color }} />
                      <span className="text-[9px] sm:text-[10px] uppercase tracking-wider font-bold text-slate-400">
                        {c.label}
                      </span>
                    </span>
                  ))}
              </div>
            </div>

            {/* Floating profile & unlocked relations panel */}
            <FloatingPanel
              node={selectedNode}
              chapter={chapter}
              allNodes={data.nodes}
              allEdges={data.edges}
              factions={data.factions}
              onClose={() => setSelectedNodeId(null)}
              onFocusNode={handleFocusRelated}
            />
          </>
        )}
      </main>
    </div>
  );
}
