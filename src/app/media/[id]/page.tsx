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
import { formatNumberingSource } from "@/lib/chapter-numbering";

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

type MediaPageProps = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** Parse ?chapter=N. Returns 1 when absent or invalid. */
function parseChapterParam(value: string | string[] | undefined): number {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw || !/^\d+$/.test(raw)) return 1;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n >= 1 ? n : 1;
}

export default function MediaGraphPage({ params, searchParams }: MediaPageProps) {
  const resolvedParams = use(params);
  const resolvedSearchParams = use(searchParams);
  const mediaId = resolvedParams.id;

  const [media, setMedia] = useState<MediaHeader | null>(null);
  const [notFoundError, setNotFoundError] = useState(false);
  const [loadError, setLoadError] = useState(false);
  // Honour ?chapter=N as the initial chapter — resolved from server-provided
  // searchParams so the first client render matches the server HTML.
  const [chapter, setChapter] = useState<number>(() =>
    parseChapterParam(resolvedSearchParams.chapter),
  );
  const [data, setData] = useState<GraphResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [focusNodeId, setFocusNodeId] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const [copiedChapter, setCopiedChapter] = useState<number | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);
  const graphCacheRef = useRef<Map<number, GraphResponse>>(new Map());

  // Keep shared/back/forward URLs aligned without triggering a Next.js navigation.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("chapter") === String(chapter)) return;
    url.searchParams.set("chapter", String(chapter));
    window.history.replaceState(
      window.history.state,
      "",
      `${url.pathname}${url.search}${url.hash}`,
    );
  }, [mediaId, chapter]);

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
  }, [mediaId, retryKey]);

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
  }, [mediaId, chapter, retryKey]);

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

  const retryLoad = () => {
    graphCacheRef.current.delete(chapter);
    setLoadError(false);
    setLoading(true);
    setRetryKey((key) => key + 1);
  };

  const copyChapterLink = async () => {
    const url = new URL(window.location.href);
    url.searchParams.set("chapter", String(chapter));
    try {
      await navigator.clipboard.writeText(url.toString());
      setCopiedChapter(chapter);
      setCopyFailed(false);
    } catch {
      setCopyFailed(true);
    }
  };

  return (
    <div className="relative w-full h-[100dvh] sm:h-[calc(100vh-4rem)] bg-[#0A0B0D] overflow-hidden flex flex-col">
      {/* Top header / control bar.
          Mobile: baris 1 = judul + pencarian, baris 2 = slider selebar layar.
          Desktop: satu baris, slider di tengah. */}
      <header className="border-b border-white/5 bg-[#0A0B0D]/80 backdrop-blur-xl px-3 sm:px-4 py-2 sm:py-0 sm:h-16 grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 sm:gap-4 shrink-0 z-30">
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
                  <span className="hidden sm:inline truncate">
                    Chapters: {formatNumberingSource(media.chapterNumberingSource)}
                  </span>
                </div>
                {media.relations.length > 0 && (
                  <div className="hidden sm:flex items-center gap-2 mt-0.5 text-[10px] text-slate-400 min-w-0">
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
                          title="Related series is not in the catalog yet"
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

        {/* Chapter sharing and character search */}
        <div className="col-start-2 row-start-1 sm:col-start-3 justify-self-end flex items-center gap-2">
          {media && (
            <button
              type="button"
              onClick={copyChapterLink}
              className="w-9 sm:w-auto h-9 rounded-full bg-white/5 px-0 sm:px-3 text-[11px] font-semibold text-slate-300 ring-1 ring-white/10 transition-colors hover:bg-white/10 hover:text-white flex items-center justify-center"
              title={copyFailed ? "Clipboard unavailable. Copy the URL from the address bar." : "Copy a link to this chapter"}
              aria-label="Copy a link to this chapter"
            >
              {copiedChapter === chapter ? (
                <>
                  <span className="sm:hidden text-emerald-300">✓</span>
                  <span className="hidden sm:inline">Copied!</span>
                </>
              ) : copyFailed ? (
                <>
                  <span className="sm:hidden text-rose-300">!</span>
                  <span className="hidden sm:inline">Copy failed</span>
                </>
              ) : (
                <>
                  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.8} className="w-4 h-4 sm:hidden">
                    <path d="M8 12l4-4M7.5 8.5l-1.8 1.8a2.8 2.8 0 004 4l1.8-1.8M12.5 11.5l1.8-1.8a2.8 2.8 0 00-4-4L8.5 7.5" strokeLinecap="round" />
                  </svg>
                  <span className="hidden sm:inline">Share chapter</span>
                </>
              )}
            </button>
          )}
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
      <main className="relative flex-1 min-h-0 w-full overflow-hidden p-2 sm:p-3 bg-[#0A0B0D] aurora flex flex-col">
        {notFoundError && (
          <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-[#0A0B0D]/90 text-slate-300 px-4 text-center">
            <p className="text-lg font-bold text-white">Series not found</p>
            <p className="text-xs text-slate-400 mt-1 max-w-sm">
              This series ID is invalid or no longer exists in the catalog.
            </p>
            <Link
              href="/#catalog"
              className="mt-4 px-4 py-2 rounded-full bg-indigo-500/20 hover:bg-indigo-500/30 text-indigo-300 text-xs font-semibold ring-1 ring-indigo-500/40 transition-colors"
            >
              Back to Catalog
            </Link>
          </div>
        )}

        {!notFoundError && loadError && !data && (
          <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-[#0A0B0D]/90 text-slate-300 px-4 text-center">
            <p className="text-lg font-bold text-white">Unable to load the character map</p>
            <p className="text-xs text-slate-400 mt-1 max-w-sm">
              The server could not be reached. Retry the request or return to the catalog.
            </p>
            <div className="mt-4 flex items-center gap-2">
              <button
                type="button"
                onClick={retryLoad}
                className="px-4 py-2 rounded-full bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition-colors cursor-pointer"
              >
                Retry
              </button>
              <Link
                href="/#catalog"
                className="px-4 py-2 rounded-full bg-white/5 hover:bg-white/10 text-slate-300 text-xs font-semibold ring-1 ring-white/10 transition-colors"
              >
                Back to Catalog
              </Link>
            </div>
          </div>
        )}

        {!notFoundError && !loadError && loading && !data && (
          <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-[#0A0B0D]/80 backdrop-blur-sm text-slate-300">
            <div className="w-12 h-12 border-4 border-white/10 border-t-indigo-400 rounded-full animate-spin mb-4" />
            <p className="text-sm font-semibold tracking-wide">
              Loading character map…
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Chapter {chapter}
            </p>
          </div>
        )}

        {!notFoundError && loadError && data && (
          <div className="absolute inset-x-3 top-3 z-30 mx-auto flex max-w-xl items-center justify-between gap-3 rounded-xl bg-rose-950/90 px-4 py-3 text-xs text-rose-100 ring-1 ring-rose-500/30" role="alert">
            <span>Chapter {chapter} could not be loaded. The previous graph is still visible.</span>
            <button type="button" onClick={retryLoad} className="shrink-0 rounded-full bg-white/10 px-3 py-1.5 font-semibold hover:bg-white/20">
              Retry
            </button>
          </div>
        )}

        {data && (
          <>
            <div className="relative flex-1 min-h-0 flex flex-col sm:block">
              <div className="relative flex-1 min-h-0 sm:h-full">
                <GraphCanvas
                  data={data}
                  onNodeClick={(id) => {
                    setSelectedNodeId(id);
                    setFocusNodeId(id);
                  }}
                  selectedNodeId={selectedNodeId}
                  focusNodeId={focusNodeId}
                  panelOpen={selectedNode !== null}
                />

            {/* Legends (desktop only; hidden on mobile to give the graph room). */}
            <div className="hidden sm:flex absolute top-6 left-6 z-20 flex-col items-start gap-1.5 max-w-[min(65%,44rem)] pointer-events-none">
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

            <p className="hidden sm:block pointer-events-none absolute bottom-4 left-1/2 z-10 -translate-x-1/2 whitespace-nowrap rounded-full bg-[#0d1322]/80 px-3 py-1.5 text-[10px] text-slate-500 ring-1 ring-white/5">
              Drag to pan · Scroll to zoom · Click a character · Use ← → for chapters
            </p>
              </div>

            {/* Floating profile & unlocked relations panel (docked below graph on mobile) */}
            <FloatingPanel
              node={selectedNode}
              chapter={chapter}
              allNodes={data.nodes}
              allEdges={data.edges}
              factions={data.factions}
              onClose={() => setSelectedNodeId(null)}
              onFocusNode={handleFocusRelated}
            />
            </div>
          </>
        )}
      </main>
    </div>
  );
}
