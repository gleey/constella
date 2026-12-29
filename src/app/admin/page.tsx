"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import Link from "next/link";
import Image from "next/image";
import AdminCharacterEditor from "@/components/AdminCharacterEditor";
import AdminDataHealth from "@/components/AdminDataHealth";
import { SITE_PAGE_SLUGS, type SitePageSlug } from "@/lib/site-page";

/**
 * Build the login URL for the CURRENT admin surface. When the admin UI is
 * served under a custom ADMIN_PATH (e.g. /console-x7k29q), the login page
 * lives under that same surface, so derive it from the current pathname
 * instead of hardcoding /admin/login.
 */
function adminBasePath(): string {
  if (typeof window === "undefined") return "/admin";
  const segs = window.location.pathname.split("/").filter(Boolean);
  return segs.length > 0 ? `/${segs[0]}` : "/admin";
}

function adminLoginHref(): string {
  return `${adminBasePath()}/login`;
}

interface MediaItem {
  id: string;
  anilistId?: number;
  title: string;
  totalChapters: number;
  coverImage: string;
  type?: string;
  chapterNumberingSource?: string;
}

interface BackgroundSyncStatus {
  isRunning: boolean;
  cancelling?: boolean;
  syncMode: "catalog" | "lore" | null;
  startedAt: string | null;
  finishedAt: string | null;
  progress: number;
  currentSeries: string;
  currentCharacter: string;
  totalSeries: number;
  completedSeries: number;
  logs: string[];
  lastError: string | null;
}

interface AniListSearchResult {
  id: number;
  title: string;
  coverImage: string;
  chapters: number | null;
  countryOfOrigin: string;
  format: string;
}

interface DraftItem {
  id: string;
  mediaId: string;
  characterName: string;
  status: string;
  unresolvedNames: string[];
  reviewedAt: string | null;
  createdAt: string;
  parsedJson?: {
    descriptions?: unknown[];
    relationships?: unknown[];
    factions?: unknown[];
    statuses?: unknown[];
  };
  media?: {
    id: string;
    title: string;
    coverImage: string;
    totalChapters: number;
    type: string;
  };
}

interface LiveRelationship {
  id: string;
  sourceCharacter: { id: string; name: string; imageUrl: string };
  targetCharacter: { id: string; name: string; imageUrl: string };
  relationType: string;
  validFrom: number;
  validUntil: number | null;
  isSensitive: boolean;
}

/**
 * Parse a single background-sync log line into a timestamp + message and tint it
 * by severity, so a manual sync is legible at a glance instead of a wall of
 * identical grey text. Raw format from the server is "[hh:mm:ss] message".
 */
function SyncLogLine({ log }: { log: string }) {
  const match = log.match(/^(\[[^\]]*\])\s?(.*)$/);
  const timestamp = match ? match[1] : "";
  const message = match ? match[2] : log;

  let color = "text-slate-400";
  const lower = message.toLowerCase();
  if (/\berror\b|gagal|warning|warn/.test(lower)) {
    color = "text-rose-400";
  } else if (/selesai|berhasil|success|done/.test(lower)) {
    color = "text-emerald-400";
  } else if (/wiki|fandom|alternatif|wikipedia|kitsu|source/.test(lower)) {
    color = "text-sky-400";
  } else if (/dedup|gabung|merge|duplicate/.test(lower)) {
    color = "text-amber-400";
  } else if (/mulai|memulai|start/.test(lower)) {
    color = "text-[#c4b5fd]";
  }

  return (
    <div className="flex items-start gap-2 leading-relaxed">
      {timestamp && (
        <span className="shrink-0 select-none text-slate-600">{timestamp}</span>
      )}
      <span className={color}>{message}</span>
    </div>
  );
}

export default function AdminPage() {
  const [activeTab, setActiveTab] = useState<"catalog" | "ingest" | "review" | "live" | "pages" | "health">("catalog");
  const [mediaList, setMediaList] = useState<MediaItem[]>([]);
  const [catalogSearchQuery, setCatalogSearchQuery] = useState("");
  const [selectedMediaId, setSelectedMediaId] = useState<string>("");
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncStatus, setSyncStatus] = useState<string | null>(null);
  const [bgStatus, setBgStatus] = useState<BackgroundSyncStatus | null>(null);
  const [deletingMediaId, setDeletingMediaId] = useState<string | null>(null);

  // Editable public site pages
  const [pageSlug, setPageSlug] = useState<SitePageSlug>("about");
  const [pageTitle, setPageTitle] = useState("");
  const [pageContent, setPageContent] = useState("");
  const [pageStatus, setPageStatus] = useState<string | null>(null);
  const [loadingPage, setLoadingPage] = useState(false);
  const [savingPage, setSavingPage] = useState(false);

  // Ingest state
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<AniListSearchResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [selectedMedia, setSelectedMedia] = useState<AniListSearchResult | null>(null);
  const [wikiSubdomain, setWikiSubdomain] = useState("");
  const [chapterNumberingSource, setChapterNumberingSource] = useState<"official_en" | "raw_kr" | "raw_jp">("official_en");
  const [totalChapters, setTotalChapters] = useState(200);
  const [autoPublish, setAutoPublish] = useState(true);
  const [isIngesting, setIsIngesting] = useState(false);
  const [ingestLogs, setIngestLogs] = useState<string[]>([]);

  // Draft Review state (global queue by default, optional series filter)
  const [drafts, setDrafts] = useState<DraftItem[]>([]);
  const [loadingDrafts, setLoadingDrafts] = useState(false);
  const [reviewStatusFilter, setReviewStatusFilter] = useState<string>("PENDING,UNRESOLVED");
  const [reviewSearchQuery, setReviewSearchQuery] = useState("");
  const [reviewSeriesId, setReviewSeriesId] = useState<string>("");
  const [isReviewSearchOpen, setIsReviewSearchOpen] = useState(false);
  const reviewSearchRef = useRef<HTMLDivElement>(null);
  const [draftActionId, setDraftActionId] = useState<string | null>(null);
  const [bulkState, setBulkState] = useState<{ running: boolean; message: string | null }>({
    running: false,
    message: null,
  });
  const [bulkConfirm, setBulkConfirm] = useState<"ai-approve" | "skip-all" | null>(null);

  // Live Editor series search state
  const [liveSeriesQuery, setLiveSeriesQuery] = useState("");
  const [isLiveSearchOpen, setIsLiveSearchOpen] = useState(false);
  const liveSearchRef = useRef<HTMLDivElement>(null);

  // Live Editor state
  const [relationships, setRelationships] = useState<LiveRelationship[]>([]);
  const [loadingRelationships, setLoadingRelationships] = useState(false);
  const [editingRelId, setEditingRelId] = useState<string | null>(null);
  const [relEditForm, setRelEditForm] = useState<{
    relationType: string;
    validFrom: number;
    validUntil: number | null;
    isSensitive: boolean;
  }>({ relationType: "", validFrom: 1, validUntil: null, isSensitive: false });

  // New relationship form
  const [characters, setCharacters] = useState<{ id: string; name: string }[]>([]);
  const [newRelForm, setNewRelForm] = useState({
    sourceCharacterId: "",
    targetCharacterId: "",
    relationType: "Ally",
    validFrom: 1,
    validUntil: null as number | null,
    isSensitive: false,
  });

  const [isTokenSet, setIsTokenSet] = useState<boolean>(true);
  const [showTokenInput, setShowTokenInput] = useState<boolean>(false);

  useEffect(() => {
    let active = true;
    fetch("/api/admin/auth")
      .then((r) => r.json())
      .then((data) => {
        if (!active) return;
        const authed = Boolean(data?.authenticated);
        setIsTokenSet(authed);
        setShowTokenInput(!authed);
      })
      .catch(() => {
        if (!active) return;
        setIsTokenSet(false);
        setShowTokenInput(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleLogout = async () => {
    try {
      await fetch("/api/admin/auth", { method: "DELETE" });
    } finally {
      window.location.href = adminLoginHref();
    }
  };

  const loadMedia = useCallback(async () => {
    try {
      const res = await fetch("/api/media");
      if (!res.ok) return;
      const list: MediaItem[] = await res.json();
      setMediaList(list);
      setSelectedMediaId((prev) => prev || (list.length > 0 ? list[0].id : ""));
    } catch (err) {
      console.error(err);
    }
  }, []);

  const handleDeleteMedia = async (mediaId: string, mediaTitle: string) => {
    if (!confirm(`Delete "${mediaTitle}" and all its characters, relationships, and factions? This cannot be undone.`)) {
      return;
    }
    setDeletingMediaId(mediaId);
    try {
      const res = await fetch(`/api/media/${mediaId}`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (res.ok) {
        setSyncStatus(`Deleted "${mediaTitle}"`);
        await loadMedia();
      } else {
        alert(`Failed to delete: ${data.error}`);
      }
    } catch (err) {
      alert(`Network error: ${err}`);
    } finally {
      setDeletingMediaId(null);
    }
  };

  const checkBgStatus = async () => {
    try {
      const res = await fetch("/api/admin/sync");
      if (res.ok) {
        const data: BackgroundSyncStatus = await res.json();
        setBgStatus(data);
      }
    } catch (err) {
      console.error(err);
    }
  };

  useEffect(() => {
    loadMedia();
    checkBgStatus();
  }, [loadMedia]);

  // Poll background sync every 2.5s if running
  useEffect(() => {
    if (!bgStatus?.isRunning) return;
    const interval = setInterval(async () => {
      try {
        const res = await fetch("/api/admin/sync");
        if (res.ok) {
          const data: BackgroundSyncStatus = await res.json();
          setBgStatus(data);
          if (!data.isRunning) {
            await loadMedia(); // refresh list when complete
          }
        }
      } catch {}
    }, 2500);
    return () => clearInterval(interval);
  }, [bgStatus?.isRunning, loadMedia]);

  // Load editable page content when the Pages tab or selected page changes.
  useEffect(() => {
    if (activeTab !== "pages") return;
    let active = true;
    setLoadingPage(true);
    setPageStatus(null);
    fetch(`/api/pages/${pageSlug}`)
      .then((r) => {
        if (!r.ok) throw new Error("Failed to load");
        return r.json();
      })
      .then((data) => {
        if (!active) return;
        setPageTitle(data.title ?? "");
        setPageContent(data.content ?? "");
      })
      .catch(() => {
        if (active) setPageStatus("Failed to load page content.");
      })
      .finally(() => {
        if (active) setLoadingPage(false);
      });
    return () => {
      active = false;
    };
  }, [activeTab, pageSlug]);

  const handleSavePage = async () => {
    setSavingPage(true);
    setPageStatus(null);
    try {
      const res = await fetch(`/api/pages/${pageSlug}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: pageTitle, content: pageContent }),
      });
      const data = await res.json();
      if (res.ok) {
        setPageStatus(`Saved. Public page /${pageSlug} is updated.`);
      } else {
        setPageStatus(`Save failed: ${data.error}`);
      }
    } catch (err) {
      setPageStatus(`Network error: ${err}`);
    } finally {
      setSavingPage(false);
    }
  };

  // Handle AI Lore Sync (Tier 2 — CONSUMES AI tokens). Same pipeline as the
  // CLI batch chain: append-only, NO-INFO markers, and a shared LLM budget.
  const handleStartLoreSync = async (anilistId?: number) => {
    setIsSyncing(true);
    setSyncStatus("Mengecek antrian lore (preview, tanpa memakai token)...");
    try {
      const previewRes = await fetch("/api/admin/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "lore", anilistId, dryRun: true }),
      });
      const previewData = await previewRes.json();
      if (!previewRes.ok || !previewData.preview) {
        setSyncStatus(`Preview gagal: ${previewData.error || "unknown error"}`);
        return;
      }
      const p = previewData.preview as {
        media: number;
        characters: number;
        estimatedCalls: number;
      };
      if (p.media === 0 || p.characters === 0) {
        setSyncStatus("Tidak ada series/karakter pending tanpa lore nyata.");
        return;
      }
      const scope = anilistId ? "1 series ini" : `${p.media} series pending`;
      const ok = confirm(
        `Jalankan AI Lore Sync untuk ${scope}?\n\n` +
          `Karakter tanpa deskripsi: ${p.characters}\n` +
          `Estimasi panggilan LLM: maks ${p.estimatedCalls} (dibatasi anggaran 500 panggilan / 600 percobaan)\n\n` +
          `Pipeline sama dengan CLI: append-only, faksi tersimpan, karakter tanpa info ditandai NO-INFO, ` +
          `dan run berhenti otomatis saat anggaran habis. MEMAKAN token AI.`,
      );
      if (!ok) {
        setSyncStatus("AI lore sync dibatalkan.");
        return;
      }
      setSyncStatus("Starting AI lore sync (memakan token AI)...");
      const res = await fetch("/api/admin/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "lore", anilistId }),
      });
      const data = await res.json();
      if (res.ok) {
        setSyncStatus(data.message || "AI lore sync started!");
        setBgStatus(data.status);
      } else {
        setSyncStatus(`Sync error: ${data.error}`);
      }
    } catch (err) {
      setSyncStatus(`Network error: ${err}`);
    } finally {
      setIsSyncing(false);
    }
  };

  const handleStopSync = async () => {
    setSyncStatus("Menghentikan sinkronisasi...");
    try {
      const res = await fetch("/api/admin/sync", { method: "DELETE" });
      const data = await res.json();
      if (res.ok) {
        setSyncStatus(data.message || "Sinkronisasi dihentikan.");
        if (data.status) setBgStatus(data.status);
      } else {
        setSyncStatus(`Gagal menghentikan: ${data.error}`);
      }
    } catch (err) {
      setSyncStatus(`Network error: ${err}`);
    }
  };
  const handleStartCatalogSync = async () => {
    setIsSyncing(true);
    setSyncStatus("Starting catalog sync (tanpa AI)...");
    try {
      const res = await fetch("/api/admin/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "catalog" }),
      });
      const data = await res.json();
      if (res.ok) {
        setSyncStatus(data.message || "Catalog sync started!");
        setBgStatus(data.status);
      } else {
        setSyncStatus(`Sync error: ${data.error}`);
      }
    } catch (err) {
      setSyncStatus(`Network error: ${err}`);
    } finally {
      setIsSyncing(false);
    }
  };

  // Handle bulk catalog import (metadata only, no AI)
  const handleCatalogImport = async () => {
    setIsSyncing(true);
    setSyncStatus("Importing catalog from AniList (metadata only)...");
    try {
      const res = await fetch("/api/admin/catalog-import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ countries: ["KR", "JP"], maxPages: 6, perPage: 50 }),
      });
      const data = await res.json();
      if (res.ok) {
        setSyncStatus(
          `Catalog import done — ${data.imported} new, ${data.updated} updated, ${data.skipped} skipped across ${data.pages} page(s).`,
        );
        await loadMedia();
      } else {
        setSyncStatus(`Import error: ${data.error}`);
      }
    } catch (err) {
      setSyncStatus(`Network error: ${err}`);
    } finally {
      setIsSyncing(false);
    }
  };

  // Handle sync ongoing releases
  const handleSyncOngoing = async () => {
    setIsSyncing(true);
    setSyncStatus("Syncing ongoing manhwa/manga updates...");
    try {
      const res = await fetch("/api/admin/catalog-import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "ongoing", maxPages: 3 }),
      });
      const data = await res.json();
      if (res.ok) {
        setSyncStatus(
          `Ongoing sync done — ${data.imported} new, ${data.updated} updated across ${data.pages} page(s).`,
        );
        await loadMedia();
      } else {
        setSyncStatus(`Sync error: ${data.error}`);
      }
    } catch (err) {
      setSyncStatus(`Network error: ${err}`);
    } finally {
      setIsSyncing(false);
    }
  };

  // Handle 1-click Fast Seed Sync
  const handleFastSeedSync = async () => {
    setIsSyncing(true);
    setSyncStatus("Seeding database with curated catalog...");
    try {
      const res = await fetch("/api/admin/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "instant" }),
      });
      const data = await res.json();
      if (res.ok) {
        setSyncStatus(`Fast sync complete! Loaded ${data.results?.length || 0} media series.`);
        await loadMedia();
      } else {
        setSyncStatus(`Sync error: ${data.error}`);
      }
    } catch (err) {
      setSyncStatus(`Network error: ${err}`);
    } finally {
      setIsSyncing(false);
    }
  };

  // Search AniList
  useEffect(() => {
    if (!searchQuery.trim() || searchQuery.length < 2) {
      setSearchResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      setIsSearching(true);
      try {
        const res = await fetch(`/api/admin/anilist/search?q=${encodeURIComponent(searchQuery)}`);
        const data = await res.json();
        setSearchResults(data);
      } catch (err) {
        console.error(err);
      } finally {
        setIsSearching(false);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  // Close search dropdowns on outside click / Escape
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (liveSearchRef.current && !liveSearchRef.current.contains(e.target as Node)) {
        setIsLiveSearchOpen(false);
      }
      if (reviewSearchRef.current && !reviewSearchRef.current.contains(e.target as Node)) {
        setIsReviewSearchOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsLiveSearchOpen(false);
        setIsReviewSearchOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  const activeLiveMedia = useMemo(
    () => mediaList.find((m) => m.id === selectedMediaId) ?? null,
    [mediaList, selectedMediaId],
  );

  const liveSeriesSuggestions = useMemo(() => {
    const q = liveSeriesQuery.trim().toLowerCase();
    const list = q
      ? mediaList.filter((m) => m.title.toLowerCase().includes(q))
      : mediaList;
    return list.slice(0, 12);
  }, [mediaList, liveSeriesQuery]);

  const reviewSeriesSuggestions = useMemo(() => {
    const q = reviewSearchQuery.trim().toLowerCase();
    const list = q
      ? mediaList.filter((m) => m.title.toLowerCase().includes(q))
      : mediaList;
    return list.slice(0, 10);
  }, [mediaList, reviewSearchQuery]);

  const activeReviewMedia = useMemo(
    () => (reviewSeriesId ? mediaList.find((m) => m.id === reviewSeriesId) ?? null : null),
    [mediaList, reviewSeriesId],
  );

  // Load drafts globally when review tab active (no series pre-selection required)
  useEffect(() => {
    if (activeTab !== "review") return;
    const controller = new AbortController();
    setLoadingDrafts(true);
    const params = new URLSearchParams();
    if (reviewStatusFilter) params.set("status", reviewStatusFilter);
    if (reviewSeriesId) params.set("mediaId", reviewSeriesId);
    if (!reviewSeriesId && reviewSearchQuery.trim()) params.set("q", reviewSearchQuery.trim());

    const qs = params.toString();
    fetch(`/api/admin/drafts${qs ? `?${qs}` : ""}`, { signal: controller.signal })
      .then((r) => r.json())
      .then((data) => setDrafts(Array.isArray(data) ? data : []))
      .catch((err) => {
        if (!(err instanceof DOMException && err.name === "AbortError")) {
          console.error(err);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingDrafts(false);
      });
    return () => controller.abort();
  }, [activeTab, reviewStatusFilter, reviewSeriesId, reviewSearchQuery]);

  const refreshDraftQueue = useCallback(async () => {
    const params = new URLSearchParams();
    if (reviewStatusFilter) params.set("status", reviewStatusFilter);
    if (reviewSeriesId) params.set("mediaId", reviewSeriesId);
    if (!reviewSeriesId && reviewSearchQuery.trim()) params.set("q", reviewSearchQuery.trim());
    const qs = params.toString();
    try {
      const res = await fetch(`/api/admin/drafts${qs ? `?${qs}` : ""}`);
      if (res.ok) {
        const data = await res.json();
        setDrafts(Array.isArray(data) ? data : []);
      }
    } catch (err) {
      console.error(err);
    }
  }, [reviewStatusFilter, reviewSeriesId, reviewSearchQuery]);

  // Quick approve: unresolved drafts auto-resolve through the same bulk AI
  // pipeline (strict name re-match, discard what still fails) so the action
  // always works without opening the Full Reviewer first.
  const handleApproveDraftInline = useCallback(
    async (d: DraftItem) => {
      if (!confirm(`Approve lore untuk "${d.characterName}"${d.media?.title ? ` (${d.media.title})` : ""}?\n\nData langsung masuk ke graph live.`)) {
        return;
      }
      setDraftActionId(d.id);
      setBulkState((s) => ({ ...s, message: null }));
      try {
        if (d.unresolvedNames.length > 0 || d.status === "UNRESOLVED") {
          const bulkRes = await fetch("/api/admin/drafts/bulk-review", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "approve", resolveUnresolved: true, statuses: [d.status], mediaId: d.mediaId, limit: 1 }),
          });
          const bulkData = await bulkRes.json().catch(() => ({}));
          if (!bulkRes.ok) {
            setBulkState({ running: false, message: `Approve gagal: ${bulkData.error ?? `HTTP ${bulkRes.status}`}` });
            return;
          }
          setBulkState({
            running: false,
            message: `"${d.characterName}" di-approve (AI auto-resolve). Descriptions, statuses & relasi yang terselesaikan masuk ke graph.`,
          });
        } else {
          const res = await fetch(`/api/admin/drafts/${d.id}/approve`, { method: "POST" });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            setBulkState({ running: false, message: `Approve gagal: ${data.error ?? `HTTP ${res.status}`}` });
            return;
          }
          setBulkState({ running: false, message: `"${d.characterName}" di-approve ke graph live.` });
        }
        await refreshDraftQueue();
      } catch (err) {
        setBulkState({ running: false, message: `Network error: ${err}` });
      } finally {
        setDraftActionId(null);
      }
    },
    [refreshDraftQueue],
  );

  const handleSkipDraftInline = useCallback(
    async (d: DraftItem) => {
      setDraftActionId(d.id);
      setBulkState((s) => ({ ...s, message: null }));
      try {
        const res = await fetch(`/api/admin/drafts/${d.id}/reject`, { method: "POST" });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setBulkState({ running: false, message: `Skip gagal: ${data.error ?? `HTTP ${res.status}`}` });
          return;
        }
        setBulkState({ running: false, message: `"${d.characterName}" dilewati (REJECTED).` });
        await refreshDraftQueue();
      } catch (err) {
        setBulkState({ running: false, message: `Network error: ${err}` });
      } finally {
        setDraftActionId(null);
      }
    },
    [refreshDraftQueue],
  );

  const handleBulkReview = useCallback(
    async (mode: "ai-approve" | "skip-all") => {
      const scope = reviewSeriesId ? `series "${activeReviewMedia?.title ?? reviewSeriesId}"` : "SEMUA series";
      const promptText =
        mode === "ai-approve"
          ? `Approve SEMUA draft (${drafts.length}) pada ${scope} dengan FULL CONTROL ke AI?\n\n- PENDING → langsung approve ke graph live.\n- UNRESOLVED → AI mencoba mapping ulang nama; yang tetap gagal dibuang dari draft, sisanya di-approve.\n\nLanjutkan?`
          : `Skip SEMUA draft (${drafts.length}) pada ${scope}?\n\nSemua draft aktif akan ditandai REJECTED dan keluar dari antrian tanpa menulis apapun ke graph. Lanjutkan?`;
      if (!confirm(promptText)) {
        setBulkConfirm(null);
        return;
      }
      setBulkConfirm(null);
      setBulkState({ running: true, message: null });
      try {
        const res = await fetch("/api/admin/drafts/bulk-review", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: mode === "ai-approve" ? "approve" : "reject",
            resolveUnresolved: mode === "ai-approve",
            statuses: reviewStatusFilter ? reviewStatusFilter.split(",").filter(Boolean) : ["PENDING", "UNRESOLVED"],
            ...(reviewSeriesId ? { mediaId: reviewSeriesId } : {}),
            limit: 500,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setBulkState({ running: false, message: `Bulk review gagal: ${data.error ?? `HTTP ${res.status}`}` });
        } else {
          setBulkState({
            running: false,
            message: `Bulk selesai: ${data.approved ?? 0} approved (${data.autoResolved ?? 0} AI auto-resolve), ${data.rejected ?? 0} skipped, ${data.failed?.length ?? 0} gagal dari ${data.matched ?? 0} draft.`,
          });
        }
        await refreshDraftQueue();
      } catch (err) {
        setBulkState({ running: false, message: `Network error: ${err}` });
      }
    },
    [reviewSeriesId, activeReviewMedia, drafts.length, reviewStatusFilter, refreshDraftQueue],
  );

  // Load live relationships & characters
  useEffect(() => {
    if (activeTab !== "live" || !selectedMediaId) return;
    setLoadingRelationships(true);

    Promise.all([
      fetch(`/api/admin/relationships?mediaId=${selectedMediaId}`).then((r) => r.json()),
      fetch(`/api/admin/characters?mediaId=${selectedMediaId}`).then((r) => r.json()),
    ])
      .then(([rels, chars]) => {
        setRelationships(Array.isArray(rels) ? rels : []);
        setCharacters(Array.isArray(chars) ? chars : []);
      })
      .catch(console.error)
      .finally(() => setLoadingRelationships(false));
  }, [activeTab, selectedMediaId]);

  // Handle Ingest
  const handleStartIngest = async () => {
    if (!selectedMedia) return;
    setIsIngesting(true);
    setIngestLogs(["Starting ingestion from AniList and Fandom API..."]);

    try {
      const res = await fetch("/api/admin/ingest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          anilistId: selectedMedia.id,
          chapterNumberingSource,
          totalChapters,
          wikiSubdomain: wikiSubdomain || selectedMedia.title.toLowerCase().replace(/[^a-z0-9]/g, "-"),
          autoPublish,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        setIngestLogs((prev) => [...prev, `Error: ${data.error || "Ingestion failed"}`]);
      } else {
        setIngestLogs((prev) => [
          ...prev,
          `Media: ${data.media?.title || "OK"}`,
          `Characters processed: ${data.charactersCount || 0}`,
          `Drafts created: ${data.draftsCount || 0}`,
          autoPublish ? "Data automatically parsed with Gemini & published live to graph!" : "Drafts saved for review.",
        ]);
        await loadMedia();
      }
    } catch (err) {
      setIngestLogs((prev) => [...prev, `Failed: ${err instanceof Error ? err.message : String(err)}`]);
    } finally {
      setIsIngesting(false);
    }
  };

  // Handle Edit Relationship
  const handleSaveRelEdit = async (relId: string) => {
    try {
      const res = await fetch(`/api/admin/relationships/${relId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(relEditForm),
      });
      if (res.ok) {
        setEditingRelId(null);
        // Refresh relationships
        const updated = await fetch(`/api/admin/relationships?mediaId=${selectedMediaId}`).then((r) => r.json());
        setRelationships(updated);
      } else {
        const err = await res.json();
        alert(`Failed to save: ${err.error}`);
      }
    } catch (err) {
      alert(`Network error: ${err}`);
    }
  };

  // Handle Delete Relationship
  const handleDeleteRel = async (relId: string) => {
    if (!confirm("Delete this relationship?")) return;
    try {
      const res = await fetch(`/api/admin/relationships/${relId}`, { method: "DELETE" });
      if (res.ok) {
        setRelationships((prev) => prev.filter((r) => r.id !== relId));
      }
    } catch (err) {
      console.error(err);
    }
  };

  // Handle Create Relationship
  const handleCreateRel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRelForm.sourceCharacterId || !newRelForm.targetCharacterId) {
      alert("Please select both source and target characters");
      return;
    }
    if (newRelForm.sourceCharacterId === newRelForm.targetCharacterId) {
      alert("Source and target characters cannot be the same");
      return;
    }

    try {
      const res = await fetch("/api/admin/relationships", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mediaId: selectedMediaId,
          ...newRelForm,
        }),
      });

      if (res.ok) {
        const updated = await fetch(`/api/admin/relationships?mediaId=${selectedMediaId}`).then((r) => r.json());
        setRelationships(updated);
        // Reset form
        setNewRelForm({
          sourceCharacterId: "",
          targetCharacterId: "",
          relationType: "Ally",
          validFrom: 1,
          validUntil: null,
          isSensitive: false,
        });
      } else {
        const err = await res.json();
        alert(`Failed to create: ${err.error}`);
      }
    } catch (err) {
      alert(`Network error: ${err}`);
    }
  };

  return (
    <div className="min-h-screen bg-[#0A0B0D] text-slate-200 aurora">
      {/* Header bar */}
      <header className="border-b border-white/5 bg-[#0A0B0D]/80 backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-7">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
            <div>
              <div className="flex items-center gap-2.5 mb-2">
                <span className="rounded-full bg-white/5 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-[#a5b4fc] ring-1 ring-white/10">
                  Admin Dashboard
                </span>
                <span className="text-xs text-slate-500">Constella control room</span>
              </div>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
                Studio &amp; Content Management
              </h1>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <button
                onClick={handleCatalogImport}
                disabled={isSyncing || bgStatus?.isRunning}
                className="px-4 py-2 rounded-full bg-[#6366f1] hover:bg-[#818cf8] text-white text-xs sm:text-sm font-semibold transition-colors shadow-lg shadow-indigo-950/40 flex items-center gap-2 disabled:opacity-50"
                title="Tarik katalog manhwa & manga dari AniList (metadata saja, tanpa AI)."
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M21 12a9 9 0 1 1-9-9" />
                  <path d="M21 3v6h-6" />
                </svg>
                {isSyncing ? "Working..." : "Load Full Catalog"}
              </button>
              <button
                onClick={handleSyncOngoing}
                disabled={isSyncing || bgStatus?.isRunning}
                className="px-4 py-2 rounded-full bg-sky-400/10 hover:bg-sky-400/20 text-sky-300 text-xs sm:text-sm font-semibold ring-1 ring-sky-400/25 transition-colors flex items-center gap-2 disabled:opacity-50"
                title="Update chapter & rilis terbaru untuk seri ongoing/releasing."
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="12" cy="12" r="9" />
                  <polyline points="12 6 12 12 16 14" />
                </svg>
                Sync Ongoing
              </button>
              <button
                onClick={() => handleStartLoreSync()}
                disabled={isSyncing || bgStatus?.isRunning}
                className="px-4 py-2 rounded-full bg-white/5 hover:bg-white/10 text-slate-200 text-xs sm:text-sm font-semibold ring-1 ring-white/10 transition-colors flex items-center gap-2 disabled:opacity-50"
                title="AI-powered: pipeline sama dengan CLI (append-only, faksi, NO-INFO, budget 500 panggilan). MEMAKAN token AI."
              >
                {bgStatus?.isRunning ? (
                  <>
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                    <span>Syncing ({bgStatus.progress}%)</span>
                  </>
                ) : (
                  <>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M12 3v3M12 18v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M3 12h3M18 12h3M4.9 19.1 7 17M17 7l2.1-2.1" />
                      <circle cx="12" cy="12" r="3" />
                    </svg>
                    AI Lore Sync
                  </>
                )}
              </button>
              {bgStatus?.isRunning && (
                <button
                  onClick={handleStopSync}
                  disabled={bgStatus.cancelling}
                  className="px-4 py-2 rounded-full bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 text-xs sm:text-sm font-semibold ring-1 ring-rose-500/30 transition-colors flex items-center gap-2 disabled:opacity-60"
                  title="Hentikan sync setelah item saat ini selesai"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <rect x="6" y="6" width="12" height="12" rx="1" />
                  </svg>
                  {bgStatus.cancelling ? "Stopping..." : "Stop Sync"}
                </button>
              )}
              <button
                onClick={handleStartCatalogSync}
                disabled={isSyncing || bgStatus?.isRunning}
                className="px-4 py-2 rounded-full bg-emerald-400/10 hover:bg-emerald-400/20 text-emerald-300 text-xs sm:text-sm font-medium ring-1 ring-emerald-400/25 transition-colors flex items-center gap-2 disabled:opacity-50"
                title="Tanpa AI: sync cover, karakter & gambar dari AniList + Fandom saja."
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
                  <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2Z" />
                </svg>
                Catalog Sync
              </button>
              <button
                onClick={handleFastSeedSync}
                disabled={isSyncing}
                className="px-4 py-2 rounded-full bg-white/5 hover:bg-white/10 text-slate-200 text-xs sm:text-sm font-medium ring-1 ring-white/10 transition-colors flex items-center gap-2 disabled:opacity-50"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M13 2 3 14h7l-1 8 10-12h-7l1-8Z" />
                </svg>
                Fast Seed
              </button>
              <button
                onClick={() => setShowTokenInput((v) => !v)}
                className={`px-3 py-2 rounded-full text-xs font-semibold ring-1 transition-colors flex items-center gap-1.5 ${
                  isTokenSet
                    ? "bg-emerald-500/10 text-emerald-300 ring-emerald-500/20 hover:bg-emerald-500/20"
                    : "bg-amber-500/10 text-amber-300 ring-amber-500/25 hover:bg-amber-500/20"
                }`}
                title="Login admin untuk otorisasi API"
              >
                <span className={`w-1.5 h-1.5 rounded-full ${isTokenSet ? "bg-emerald-400" : "bg-amber-400 animate-pulse"}`} />
                <span>{isTokenSet ? "Session Active" : "Login Admin"}</span>
              </button>
              {isTokenSet && (
                <button
                  onClick={handleLogout}
                  className="px-3 py-2 rounded-full bg-white/5 hover:bg-rose-500/15 text-slate-300 hover:text-rose-200 text-xs font-medium ring-1 ring-white/10 hover:ring-rose-500/30 transition-colors cursor-pointer"
                  title="Keluar dari sesi admin"
                >
                  Logout
                </button>
              )}
              <Link
                href="/"
                className="px-4 py-2 rounded-full bg-white/5 hover:bg-white/10 text-slate-300 text-xs sm:text-sm font-medium ring-1 ring-white/10 transition-colors"
              >
                Back to Site
              </Link>
            </div>
          </div>

          {showTokenInput && (
            <div className="mt-4 p-4 rounded-xl bg-white/[0.04] border border-white/10 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 text-xs animate-fade-in">
              <div className="space-y-0.5">
                <p className="font-semibold text-white">Login diperlukan</p>
                <p className="text-slate-400 text-[11px]">
                  Masuk dengan username &amp; password admin. Sesi disimpan aman sebagai cookie (httpOnly), tanpa menyimpan token di browser.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Link
                  href={adminLoginHref()}
                  className="px-4 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors"
                >
                  Buka Halaman Login
                </Link>
                <button
                  type="button"
                  onClick={() => setShowTokenInput(false)}
                  className="px-2 py-1.5 text-slate-400 hover:text-slate-200 text-xs cursor-pointer"
                >
                  Tutup
                </button>
              </div>
            </div>
          )}

          {syncStatus && (
            <div className="mt-5 rounded-xl bg-[#818cf8]/10 px-4 py-3 text-xs text-[#c7d2fe] ring-1 ring-[#818cf8]/25">
              {syncStatus}
            </div>
          )}

          {/* Active Background Sync Monitor */}
          {bgStatus && (bgStatus.isRunning || bgStatus.logs.length > 0) && (
            <div className="mt-5 p-4 rounded-2xl bg-white/[0.03] ring-1 ring-white/10">
              <div className="flex items-center justify-between gap-4 mb-3">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <span
                    className={`w-2.5 h-2.5 rounded-full ${
                      bgStatus.isRunning ? "bg-emerald-400 animate-ping" : "bg-[#818cf8]"
                    }`}
                  />
                  <span className="text-xs font-bold uppercase tracking-wider text-white">
                    {bgStatus.cancelling
                      ? "Stopping after current item…"
                      : bgStatus.isRunning
                        ? bgStatus.syncMode === "lore"
                          ? "AI Lore Sync Active (consumes AI tokens)"
                          : "Catalog Sync Active (no AI)"
                        : "Last Sync Results"}
                  </span>
                  {bgStatus.currentSeries && (
                    <span className="text-xs text-[#7dd3fc] px-2 py-0.5 rounded-full bg-[#38bdf8]/10 ring-1 ring-[#38bdf8]/20">
                      Series: {bgStatus.currentSeries}
                    </span>
                  )}
                  {bgStatus.currentCharacter && (
                    <span className="text-xs text-[#c4b5fd] px-2 py-0.5 rounded-full bg-[#a78bfa]/10 ring-1 ring-[#a78bfa]/20">
                      Character: {bgStatus.currentCharacter}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-xs font-mono text-slate-400 font-semibold">
                    {bgStatus.completedSeries} / {bgStatus.totalSeries} Series ({bgStatus.progress}%)
                  </span>
                  {bgStatus.isRunning && (
                    <button
                      onClick={handleStopSync}
                      className="px-3 py-1 rounded-full bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 text-xs font-semibold ring-1 ring-rose-500/30 transition-colors cursor-pointer flex items-center gap-1.5"
                      title="Hentikan proses sync setelah seri saat ini selesai"
                    >
                      <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                        <rect x="6" y="6" width="12" height="12" rx="1" />
                      </svg>
                      {bgStatus.cancelling ? "Stopping..." : "Cancel / Stop"}
                    </button>
                  )}
                </div>
              </div>

              {/* Progress bar */}
              <div className="w-full bg-white/[0.06] rounded-full h-2 overflow-hidden mb-3">
                <div
                  className="bg-[#818cf8] h-2 rounded-full transition-all duration-300"
                  style={{ width: `${bgStatus.progress}%` }}
                />
              </div>

              {/* Live Terminal Log Viewer */}
              <div className="bg-black/40 rounded-xl p-3 max-h-56 overflow-y-auto font-mono text-[11px] space-y-0.5 ring-1 ring-white/5">
                {bgStatus.logs.length === 0 ? (
                  <div className="text-slate-500">Waiting for logs...</div>
                ) : (
                  bgStatus.logs.slice(-30).map((log, i) => <SyncLogLine key={i} log={log} />)
                )}
              </div>
            </div>
          )}

          {/* Tab navigation */}
          <div className="mt-6 flex flex-wrap gap-2">
            <button
              onClick={() => setActiveTab("catalog")}
              className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-medium transition-colors ${
                activeTab === "catalog"
                  ? "bg-white/[0.08] text-[#a5b4fc] ring-1 ring-white/10"
                  : "text-slate-400 hover:bg-white/5 hover:text-slate-200"
              }`}
            >
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
                <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
              </svg>
              Manga Catalog ({mediaList.length})
            </button>
            <button
              onClick={() => setActiveTab("ingest")}
              className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-medium transition-colors ${
                activeTab === "ingest"
                  ? "bg-white/[0.08] text-[#a5b4fc] ring-1 ring-white/10"
                  : "text-slate-400 hover:bg-white/5 hover:text-slate-200"
              }`}
            >
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 3v12" />
                <path d="m7 10 5 5 5-5" />
                <path d="M5 21h14" />
              </svg>
              Ingest AniList &amp; Fandom
            </button>
            <button
              onClick={() => setActiveTab("live")}
              className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-medium transition-colors ${
                activeTab === "live"
                  ? "bg-white/[0.08] text-[#a5b4fc] ring-1 ring-white/10"
                  : "text-slate-400 hover:bg-white/5 hover:text-slate-200"
              }`}
            >
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="5" cy="6" r="2.2" />
                <circle cx="19" cy="6" r="2.2" />
                <circle cx="12" cy="18" r="2.2" />
                <path d="M7.2 6h9.6M6.4 8.1l4.4 7.8M17.6 8.1l-4.4 7.8" />
              </svg>
              Live Relations Editor
            </button>
            <button
              onClick={() => setActiveTab("review")}
              className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-medium transition-colors ${
                activeTab === "review"
                  ? "bg-white/[0.08] text-[#a5b4fc] ring-1 ring-white/10"
                  : "text-slate-400 hover:bg-white/5 hover:text-slate-200"
              }`}
            >
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <rect x="8" y="2" width="8" height="4" rx="1" />
                <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
                <path d="m9 14 2 2 4-4" />
              </svg>
              Draft Reviews
            </button>
            <button
              onClick={() => setActiveTab("health")}
              className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-medium transition-colors ${
                activeTab === "health"
                  ? "bg-white/[0.08] text-[#a5b4fc] ring-1 ring-white/10"
                  : "text-slate-400 hover:bg-white/5 hover:text-slate-200"
              }`}
            >
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M20 13c0 5-3.5 7.5-8 9-4.5-1.5-8-4-8-9V5l8-3 8 3z" />
                <path d="m9 12 2 2 4-4" />
              </svg>
              Data Health
            </button>
            <button
              onClick={() => setActiveTab("pages")}
              className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-medium transition-colors ${
                activeTab === "pages"
                  ? "bg-white/[0.08] text-[#a5b4fc] ring-1 ring-white/10"
                  : "text-slate-400 hover:bg-white/5 hover:text-slate-200"
              }`}
            >
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <path d="M14 2v6h6" />
                <path d="M8 13h8M8 17h5" />
              </svg>
              Site Pages
            </button>
            <Link
              href={`${adminBasePath()}/activity`}
              className="inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-medium text-slate-400 hover:bg-white/5 hover:text-slate-200 transition-colors"
            >
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
              </svg>
              Persistent Sync Logs
            </Link>
            <Link
              href={`${adminBasePath()}/console`}
              className="inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-medium text-slate-400 hover:bg-white/5 hover:text-slate-200 transition-colors"
            >
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="4 17 10 11 4 5" />
                <line x1="12" y1="19" x2="20" y2="19" />
              </svg>
              Server Console
            </Link>
            <Link
              href={`${adminBasePath()}/settings`}
              className="inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-medium text-slate-400 hover:bg-white/5 hover:text-slate-200 transition-colors"
            >
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h0a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h0a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v0a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
              </svg>
              AI Settings
            </Link>
            <Link
              href={`${adminBasePath()}/tickets`}
              className="inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-medium text-slate-400 hover:bg-white/5 hover:text-slate-200 transition-colors"
            >
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 9V7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2a3 3 0 0 0 0 6v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a3 3 0 0 0 0-6Z" />
                <path d="M13 5v2" />
                <path d="M13 17v2" />
                <path d="M13 11v2" />
              </svg>
              Support Tickets
            </Link>
            <Link
              href={`${adminBasePath()}/status`}
              className="inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-medium text-slate-400 hover:bg-white/5 hover:text-slate-200 transition-colors"
            >
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 3v18h18" />
                <path d="M7 15l4-6 4 3 5-8" />
              </svg>
              Coverage Status
            </Link>
          </div>
        </div>
      </header>

      {/* Main content */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-8">
        {/* Media Series Selector (Live Relations Editor — home-style search bar) */}
        {activeTab === "live" && (
          <div className="mb-6 p-4 rounded-2xl bg-white/[0.03] ring-1 ring-white/10 space-y-3">
            <div className="flex items-center justify-between flex-wrap gap-3">
              <div className="flex items-center gap-2.5 flex-wrap">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Active Series:
                </span>
                {activeLiveMedia ? (
                  <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-500/15 text-[#c7d2fe] ring-1 ring-indigo-500/35 text-xs font-semibold">
                    <span className="truncate max-w-[260px]">{activeLiveMedia.title}</span>
                    <span className="text-indigo-300/80 font-mono">
                      {activeLiveMedia.totalChapters} Ch.
                    </span>
                  </span>
                ) : (
                  <span className="text-xs text-slate-500">Pilih series lewat kolom pencarian di bawah</span>
                )}
              </div>

              {selectedMediaId && (
                <Link
                  href={`/media/${selectedMediaId}`}
                  className="text-xs text-[#7dd3fc] hover:text-sky-200 transition-colors inline-flex items-center gap-1"
                >
                  Open Live Graph Page
                  <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M7 17 17 7M9 7h8v8" />
                  </svg>
                </Link>
              )}
            </div>

            <div ref={liveSearchRef} className="relative w-full">
              <div
                className={`relative flex items-center w-full h-12 px-4 rounded-2xl bg-[#0f172a]/95 backdrop-blur-xl border-2 transition-all duration-200 shadow-lg ${
                  isLiveSearchOpen
                    ? "border-indigo-400 ring-4 ring-indigo-500/20 shadow-indigo-950/50"
                    : "border-indigo-500/40 hover:border-indigo-400/80 ring-1 ring-white/10 shadow-black/40"
                }`}
              >
                <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.8} className="w-5 h-5 text-indigo-400 shrink-0 mr-3 pointer-events-none" aria-hidden>
                  <circle cx="9" cy="9" r="6" />
                  <path d="m14 14 3.5 3.5" strokeLinecap="round" />
                </svg>
                <input
                  type="text"
                  value={liveSeriesQuery}
                  onChange={(e) => {
                    setLiveSeriesQuery(e.target.value);
                    setIsLiveSearchOpen(true);
                  }}
                  onFocus={() => setIsLiveSearchOpen(true)}
                  placeholder={
                    activeLiveMedia
                      ? `Ganti series (saat ini: ${activeLiveMedia.title})...`
                      : "Cari judul manga/manhwa untuk edit relasi..."
                  }
                  className="w-full bg-transparent text-sm text-white placeholder-slate-400 focus:outline-none font-medium"
                />
                {liveSeriesQuery && (
                  <button
                    type="button"
                    onClick={() => setLiveSeriesQuery("")}
                    className="p-1 rounded-full text-slate-400 hover:text-white hover:bg-white/10 transition cursor-pointer shrink-0"
                    aria-label="Clear series search"
                  >
                    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={2} className="w-4 h-4">
                      <path d="M5 5l10 10M15 5L5 15" strokeLinecap="round" />
                    </svg>
                  </button>
                )}
              </div>

              {isLiveSearchOpen && (
                <div className="absolute top-full left-0 right-0 mt-2 p-2 bg-[#0d1424]/98 backdrop-blur-2xl rounded-2xl border-2 border-indigo-500/30 ring-1 ring-white/10 shadow-2xl shadow-black/80 z-50 max-h-80 overflow-y-auto divide-y divide-white/5">
                  {liveSeriesSuggestions.length === 0 ? (
                    <div className="p-5 text-center text-xs text-slate-400">
                      Tidak ada series yang cocok dengan &ldquo;{liveSeriesQuery}&rdquo;.
                    </div>
                  ) : (
                    liveSeriesSuggestions.map((m) => {
                      const isCurrent = m.id === selectedMediaId;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => {
                            setSelectedMediaId(m.id);
                            setLiveSeriesQuery("");
                            setIsLiveSearchOpen(false);
                          }}
                          className={`w-full text-left px-3 py-2.5 rounded-xl flex items-center gap-3 transition-colors cursor-pointer ${
                            isCurrent
                              ? "bg-indigo-500/20 text-white"
                              : "hover:bg-white/[0.06] text-slate-200"
                          }`}
                        >
                          {m.coverImage ? (
                            <Image
                              src={m.coverImage}
                              alt={m.title}
                              width={32}
                              height={44}
                              unoptimized
                              className="w-8 h-11 object-cover rounded-lg bg-black/40 shrink-0 ring-1 ring-white/10"
                            />
                          ) : (
                            <div className="w-8 h-11 rounded-lg bg-black/40 shrink-0 ring-1 ring-white/10" />
                          )}
                          <div className="flex-1 min-w-0">
                            <div className="text-sm font-semibold truncate">{m.title}</div>
                            <div className="text-[11px] text-slate-400 flex items-center gap-2 mt-0.5">
                              <span>{m.type || "MANHWA"}</span>
                              <span aria-hidden>·</span>
                              <span className="font-mono">{m.totalChapters} Ch.</span>
                            </div>
                          </div>
                          {isCurrent && (
                            <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-indigo-500/30 text-indigo-200">
                              Active
                            </span>
                          )}
                        </button>
                      );
                    })
                  )}
                </div>
              )}
            </div>
          </div>
        )}

{/* TAB 1: CATALOG OVERVIEW */}
        {activeTab === "catalog" && (
          <div className="space-y-6">
            <div className="flex items-start justify-between gap-4 flex-wrap">
              <div>
                <h2 className="text-lg font-bold text-white">Active Manga &amp; Manhwa Series</h2>
                <p className="text-xs text-slate-400">
                  Series loaded into the database with temporal character graphs.
                </p>
              </div>
              <button
                onClick={handleFastSeedSync}
                disabled={isSyncing}
                className="rounded-full bg-white/5 hover:bg-white/10 px-4 py-2 text-xs font-semibold text-slate-200 ring-1 ring-white/10 transition-colors disabled:opacity-50"
              >
                Refresh / Re-sync
              </button>
            </div>

            {/* Search/Filter Bar */}
            <div className="p-4 rounded-2xl bg-white/[0.03] ring-1 ring-white/10">
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
                Search Series
              </label>
              <input
                type="text"
                value={catalogSearchQuery}
                onChange={(e) => setCatalogSearchQuery(e.target.value)}
                placeholder="Filter by title..."
                className="w-full bg-black/30 border border-white/10 rounded-xl px-4 py-2.5 text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-[#818cf8]"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {mediaList
                .filter((m) =>
                  m.title.toLowerCase().includes(catalogSearchQuery.toLowerCase())
                )
                .map((m) => (
                <div
                  key={m.id}
                  className="p-4 rounded-2xl bg-white/[0.03] ring-1 ring-white/10 hover:ring-[#6366f1]/50 transition-colors flex gap-4 items-center"
                >
                  {m.coverImage ? (
                    <Image
                      src={m.coverImage}
                      alt={m.title}
                      width={64}
                      height={96}
                      unoptimized
                      className="w-16 h-24 object-cover rounded-xl bg-black/30 shrink-0 ring-1 ring-white/10"
                    />
                  ) : (
                    <div className="w-16 h-24 rounded-xl bg-black/30 shrink-0 ring-1 ring-white/10" />
                  )}
                  <div className="flex-1 min-w-0">
                    <h3 className="font-bold text-white text-base truncate">{m.title}</h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Chapters: <span className="text-slate-200 font-semibold">{m.totalChapters}</span>
                    </p>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Source: <span className="text-[#7dd3fc]">{m.chapterNumberingSource || "official_en"}</span>
                    </p>
                    <div className="mt-3 flex items-center gap-2 flex-wrap">
                      <Link
                        href={`/media/${m.id}`}
                        className="px-2.5 py-1 rounded-full bg-[#38bdf8]/10 text-[#7dd3fc] ring-1 ring-[#38bdf8]/25 text-xs font-medium hover:bg-[#38bdf8]/20 transition-colors"
                      >
                        View Graph
                      </Link>
                      <button
                        onClick={() => {
                          setSelectedMediaId(m.id);
                          setActiveTab("live");
                        }}
                        className="px-2.5 py-1 rounded-full bg-white/5 text-slate-300 ring-1 ring-white/10 text-xs hover:bg-white/10 transition-colors"
                      >
                        Edit Relations
                      </button>
                      {m.anilistId && (
                        <button
                          onClick={() => handleStartLoreSync(m.anilistId)}
                          disabled={bgStatus?.isRunning}
                          className="px-2.5 py-1 rounded-full bg-[#818cf8]/10 text-[#a5b4fc] ring-1 ring-[#818cf8]/25 text-xs font-medium hover:bg-[#818cf8]/20 transition-colors disabled:opacity-50"
                        >
                          AI Lore Sync
                        </button>
                      )}
                      <button
                        onClick={() => handleDeleteMedia(m.id, m.title)}
                        disabled={deletingMediaId === m.id}
                        className="px-2.5 py-1 rounded-full bg-rose-400/10 text-[#fda4af] ring-1 ring-rose-400/25 text-xs font-medium hover:bg-rose-400/20 transition-colors disabled:opacity-50"
                      >
                        {deletingMediaId === m.id ? "Deleting..." : "Delete"}
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TAB 2: INGESTION */}
        {activeTab === "ingest" && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
            <div className="space-y-6">
              <div>
                <h2 className="text-lg font-bold text-white">Search &amp; Import from AniList</h2>
                <p className="text-xs text-slate-400">
                  Search manga/manhwa by title. Filters strictly to English and Raw translations.
                </p>
              </div>

              {/* Search input */}
              <div>
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Type title (e.g. Solo Leveling, Omniscient Reader)..."
                  className="w-full bg-white/[0.03] ring-1 ring-white/10 rounded-lg px-4 py-2.5 text-sm text-gray-200 placeholder-gray-500 focus:outline-none focus:border-[#818cf8]"
                />
              </div>

              {/* Search results dropdown */}
              {isSearching ? (
                <div className="p-4 text-center text-xs text-slate-400">Searching AniList...</div>
              ) : searchResults.length > 0 ? (
                <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                  {searchResults.map((res) => (
                    <div
                      key={res.id}
                      onClick={() => {
                        setSelectedMedia(res);
                        setTotalChapters(res.chapters || 200);
                        setWikiSubdomain(res.title.toLowerCase().replace(/[^a-z0-9]/g, "-"));
                      }}
                      className={`p-3 rounded-lg border flex gap-3 items-center cursor-pointer transition-colors ${
                        selectedMedia?.id === res.id
                          ? "bg-[#818cf8]/10 border-[#818cf8]"
                          : "bg-white/[0.03] border-white/10 hover:bg-[#1a233a]"
                      }`}
                    >
                      {res.coverImage ? (
                        <Image
                          src={res.coverImage}
                          alt={res.title}
                          width={40}
                          height={56}
                          unoptimized
                          className="w-10 h-14 object-cover rounded bg-[#0A0B0D] shrink-0"
                        />
                      ) : (
                        <div className="w-10 h-14 rounded bg-[#0A0B0D] shrink-0" />
                      )}
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-semibold text-white truncate">{res.title}</div>
                        <div className="text-xs text-slate-400 mt-0.5">
                          {res.format} • {res.countryOfOrigin} • {res.chapters ? `${res.chapters} ch` : "Ongoing"}
                        </div>
                      </div>
                      {selectedMedia?.id === res.id && (
                        <span className="text-xs font-bold text-[#818cf8]">Selected ✓</span>
                      )}
                    </div>
                  ))}
                </div>
              ) : searchQuery.length >= 2 ? (
                <div className="p-4 text-center text-xs text-slate-500">No matching series found</div>
              ) : null}
            </div>

            {/* Ingestion Parameters */}
            <div className="p-6 rounded-xl bg-white/[0.03] ring-1 ring-white/10 space-y-5">
              <h3 className="font-bold text-white text-base">Ingestion Settings</h3>

              {selectedMedia ? (
                <div className="p-3 rounded-lg bg-[#0A0B0D] ring-1 ring-white/10 flex gap-3 items-center">
                  {selectedMedia.coverImage ? (
                    <Image
                      src={selectedMedia.coverImage}
                      alt={selectedMedia.title}
                      width={48}
                      height={64}
                      unoptimized
                      className="w-12 h-16 object-cover rounded"
                    />
                  ) : (
                    <div className="w-12 h-16 rounded bg-white/5 shrink-0" />
                  )}
                  <div>
                    <div className="font-bold text-white text-sm">{selectedMedia.title}</div>
                    <div className="text-xs text-slate-400">AniList ID: {selectedMedia.id}</div>
                  </div>
                </div>
              ) : (
                <div className="p-4 rounded-lg bg-[#0A0B0D] ring-1 ring-white/10 text-xs text-slate-500 text-center">
                  Select a manga/manhwa from the left panel to configure ingestion
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Fandom Wiki Subdomain
                </label>
                <input
                  type="text"
                  value={wikiSubdomain}
                  onChange={(e) => setWikiSubdomain(e.target.value)}
                  placeholder="e.g. solo-leveling"
                  className="w-full bg-[#0A0B0D] ring-1 ring-white/10 rounded-lg px-3 py-2 text-sm text-gray-200 focus:outline-none focus:border-[#818cf8]"
                />
                <span className="text-[11px] text-slate-500 mt-1 block">
                  Scrapes character pages from https://&#123;subdomain&#125;.fandom.com
                </span>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Chapter Numbering Baseline
                </label>
                <select
                  value={chapterNumberingSource}
                  onChange={(e) => setChapterNumberingSource(e.target.value as "official_en" | "raw_kr" | "raw_jp")}
                  className="w-full bg-[#0A0B0D] ring-1 ring-white/10 rounded-lg px-3 py-2 text-sm text-gray-200 focus:outline-none focus:border-[#818cf8]"
                >
                  <option value="official_en">Official English Translation (Webtoon/Tapas)</option>
                  <option value="raw_kr">Raw Korean (Kakao/Naver)</option>
                  <option value="raw_jp">Raw Japanese (Shueisha/Kodansha)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Total Chapters
                </label>
                <input
                  type="number"
                  value={totalChapters}
                  onChange={(e) => setTotalChapters(Number(e.target.value))}
                  min={1}
                  className="w-full bg-[#0A0B0D] ring-1 ring-white/10 rounded-lg px-3 py-2 text-sm text-gray-200 focus:outline-none focus:border-[#818cf8]"
                />
              </div>

              <div className="flex items-center gap-2 pt-2">
                <input
                  type="checkbox"
                  id="autoPublish"
                  checked={autoPublish}
                  onChange={(e) => setAutoPublish(e.target.checked)}
                  className="rounded border-white/10 bg-[#0A0B0D] text-[#818cf8] focus:ring-0"
                />
                <label htmlFor="autoPublish" className="text-xs text-slate-300 cursor-pointer">
                  Direct Publish (parse with Gemini &amp; immediately promote clean data to graph)
                </label>
              </div>

              <button
                onClick={handleStartIngest}
                disabled={!selectedMedia || isIngesting}
                className="w-full py-2.5 rounded-lg bg-[#818cf8] hover:bg-[#a78bfa] text-white font-semibold text-sm transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isIngesting ? "Ingesting & Processing..." : "Start Ingestion Pipeline"}
              </button>

              {/* Logs */}
              {ingestLogs.length > 0 && (
                <div className="p-3 rounded-lg bg-[#0A0B0D] ring-1 ring-white/10 space-y-1 text-xs font-mono max-h-48 overflow-y-auto">
                  {ingestLogs.map((log, i) => (
                    <div key={i} className="text-slate-300">
                      {log}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 3: LIVE RELATIONS EDITOR */}
        {activeTab === "live" && (
          <div className="space-y-8">
            {/* Create New Relationship Form */}
            <div className="p-6 rounded-xl bg-white/[0.03] ring-1 ring-white/10">
              <h3 className="font-bold text-white text-base mb-4">Add New Relationship</h3>
              <form onSubmit={handleCreateRel} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-400 mb-1">Source Character</label>
                  <select
                    value={newRelForm.sourceCharacterId}
                    onChange={(e) => setNewRelForm({ ...newRelForm, sourceCharacterId: e.target.value })}
                    required
                    className="w-full bg-[#0A0B0D] ring-1 ring-white/10 rounded-lg px-3 py-2 text-xs text-gray-200"
                  >
                    <option value="">Select source...</option>
                    {characters.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-400 mb-1">Target Character</label>
                  <select
                    value={newRelForm.targetCharacterId}
                    onChange={(e) => setNewRelForm({ ...newRelForm, targetCharacterId: e.target.value })}
                    required
                    className="w-full bg-[#0A0B0D] ring-1 ring-white/10 rounded-lg px-3 py-2 text-xs text-gray-200"
                  >
                    <option value="">Select target...</option>
                    {characters.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-400 mb-1">Relation Type</label>
                  <input
                    type="text"
                    value={newRelForm.relationType}
                    onChange={(e) => setNewRelForm({ ...newRelForm, relationType: e.target.value })}
                    required
                    placeholder="e.g. Ally, Enemy, Mentor"
                    className="w-full bg-[#0A0B0D] ring-1 ring-white/10 rounded-lg px-3 py-2 text-xs text-gray-200"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-400 mb-1">Valid From (Ch.)</label>
                  <input
                    type="number"
                    value={newRelForm.validFrom}
                    onChange={(e) => setNewRelForm({ ...newRelForm, validFrom: Number(e.target.value) })}
                    min={1}
                    required
                    className="w-full bg-[#0A0B0D] ring-1 ring-white/10 rounded-lg px-3 py-2 text-xs text-gray-200"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-400 mb-1">Valid Until (Ch. / null)</label>
                  <input
                    type="number"
                    value={newRelForm.validUntil ?? ""}
                    onChange={(e) =>
                      setNewRelForm({
                        ...newRelForm,
                        validUntil: e.target.value ? Number(e.target.value) : null,
                      })
                    }
                    placeholder="Ongoing (null)"
                    className="w-full bg-[#0A0B0D] ring-1 ring-white/10 rounded-lg px-3 py-2 text-xs text-gray-200"
                  />
                </div>

                <div className="flex flex-col justify-end">
                  <button
                    type="submit"
                    className="w-full py-2 bg-[#818cf8] hover:bg-[#a78bfa] text-white rounded-lg text-xs font-semibold transition-colors"
                  >
                    + Add Relationship
                  </button>
                </div>
              </form>
            </div>

            {/* Existing Relationships Table */}
            <div className="rounded-xl bg-white/[0.03] ring-1 ring-white/10 overflow-hidden">
              <div className="p-4 border-b border-white/10 flex items-center justify-between">
                <h3 className="font-bold text-white text-sm">
                  Active Relationships ({relationships.length})
                </h3>
              </div>

              {loadingRelationships ? (
                <div className="p-8 text-center text-xs text-slate-400">Loading relationships...</div>
              ) : relationships.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">No relationships found for this series.</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs text-slate-300">
                    <thead className="bg-[#0A0B0D] text-slate-400 uppercase tracking-wider text-[10px]">
                      <tr>
                        <th className="p-3">Source Character</th>
                        <th className="p-3">Target Character</th>
                        <th className="p-3">Relation Type</th>
                        <th className="p-3">Valid From</th>
                        <th className="p-3">Valid Until</th>
                        <th className="p-3">Sensitive?</th>
                        <th className="p-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1e293b]">
                      {relationships.map((r) => {
                        const isEditing = editingRelId === r.id;
                        return (
                          <tr key={r.id} className="hover:bg-[#1a233a] transition-colors">
                            <td className="p-3 font-medium text-white flex items-center gap-2">
                              {r.sourceCharacter.imageUrl ? (
                                <Image
                                  src={r.sourceCharacter.imageUrl}
                                  alt={r.sourceCharacter.name}
                                  width={24}
                                  height={24}
                                  unoptimized
                                  className="w-6 h-6 rounded-full object-cover bg-gray-800 shrink-0"
                                />
                              ) : (
                                <span className="w-6 h-6 rounded-full bg-gray-800 text-[10px] flex items-center justify-center shrink-0">
                                  {r.sourceCharacter.name.slice(0, 1).toUpperCase()}
                                </span>
                              )}
                              {r.sourceCharacter.name}
                            </td>
                            <td className="p-3 font-medium text-white">
                              <div className="flex items-center gap-2">
                                {r.targetCharacter.imageUrl ? (
                                  <Image
                                    src={r.targetCharacter.imageUrl}
                                    alt={r.targetCharacter.name}
                                    width={24}
                                    height={24}
                                    unoptimized
                                    className="w-6 h-6 rounded-full object-cover bg-gray-800 shrink-0"
                                  />
                                ) : (
                                  <span className="w-6 h-6 rounded-full bg-gray-800 text-[10px] flex items-center justify-center shrink-0">
                                    {r.targetCharacter.name.slice(0, 1).toUpperCase()}
                                  </span>
                                )}
                                {r.targetCharacter.name}
                              </div>
                            </td>

                            <td className="p-3">
                              {isEditing ? (
                                <input
                                  type="text"
                                  value={relEditForm.relationType}
                                  onChange={(e) => setRelEditForm({ ...relEditForm, relationType: e.target.value })}
                                  className="bg-[#0A0B0D] ring-1 ring-white/10 rounded px-2 py-1 text-xs text-white"
                                />
                              ) : (
                                <span className="px-2 py-0.5 rounded bg-[#818cf8]/15 text-[#818cf8] border border-[#818cf8]/20 font-medium">
                                  {r.relationType}
                                </span>
                              )}
                            </td>

                            <td className="p-3">
                              {isEditing ? (
                                <input
                                  type="number"
                                  value={relEditForm.validFrom}
                                  onChange={(e) => setRelEditForm({ ...relEditForm, validFrom: Number(e.target.value) })}
                                  className="w-16 bg-[#0A0B0D] ring-1 ring-white/10 rounded px-2 py-1 text-xs text-white"
                                />
                              ) : (
                                `Ch. ${r.validFrom}`
                              )}
                            </td>

                            <td className="p-3">
                              {isEditing ? (
                                <input
                                  type="number"
                                  value={relEditForm.validUntil ?? ""}
                                  onChange={(e) =>
                                    setRelEditForm({
                                      ...relEditForm,
                                      validUntil: e.target.value ? Number(e.target.value) : null,
                                    })
                                  }
                                  placeholder="null"
                                  className="w-16 bg-[#0A0B0D] ring-1 ring-white/10 rounded px-2 py-1 text-xs text-white"
                                />
                              ) : r.validUntil ? (
                                `Ch. ${r.validUntil}`
                              ) : (
                                <span className="text-slate-500">Ongoing</span>
                              )}
                            </td>

                            <td className="p-3">
                              {isEditing ? (
                                <input
                                  type="checkbox"
                                  checked={relEditForm.isSensitive}
                                  onChange={(e) => setRelEditForm({ ...relEditForm, isSensitive: e.target.checked })}
                                  className="rounded border-white/10 bg-[#0A0B0D] text-[#818cf8]"
                                />
                              ) : r.isSensitive ? (
                                <span className="text-amber-300 font-semibold">Yes (Spoiler)</span>
                              ) : (
                                <span className="text-slate-400">No</span>
                              )}
                            </td>

                            <td className="p-3 text-right">
                              {isEditing ? (
                                <div className="flex items-center justify-end gap-2">
                                  <button
                                    onClick={() => handleSaveRelEdit(r.id)}
                                    className="px-2 py-1 bg-[#34d399]/20 text-emerald-300 rounded text-[11px] font-semibold hover:bg-[#34d399]/30"
                                  >
                                    Save
                                  </button>
                                  <button
                                    onClick={() => setEditingRelId(null)}
                                    className="px-2 py-1 bg-white/10 text-slate-400 rounded text-[11px] hover:text-white"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <div className="flex items-center justify-end gap-2">
                                  <button
                                    onClick={() => {
                                      setEditingRelId(r.id);
                                      setRelEditForm({
                                        relationType: r.relationType,
                                        validFrom: r.validFrom,
                                        validUntil: r.validUntil,
                                        isSensitive: r.isSensitive,
                                      });
                                    }}
                                    className="px-2 py-1 bg-white/10 text-slate-300 rounded text-[11px] hover:bg-[#334155]"
                                  >
                                    Edit
                                  </button>
                                  <button
                                    onClick={() => handleDeleteRel(r.id)}
                                    className="px-2 py-1 bg-[#f87171]/15 text-[#fda4af] rounded text-[11px] hover:bg-[#f87171]/25"
                                  >
                                    Delete
                                  </button>
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Character editor: fix AI-approved lore (debut, descriptions, status) */}
            {selectedMediaId && <AdminCharacterEditor mediaId={selectedMediaId} />}
          </div>
        )}

        {/* TAB 4: DRAFT REVIEWS */}
        {activeTab === "review" && (
          <div className="space-y-6">
            <div className="flex items-start justify-between gap-4 flex-wrap">
              <div>
                <h2 className="text-lg font-bold text-white">Draft Reviews &amp; Name Resolution</h2>
                <p className="text-xs text-slate-400">
                  Global ingestion review queue across all series. Filter by series or character below.
                </p>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="px-3 py-1 rounded-full text-xs font-mono font-semibold bg-white/5 ring-1 ring-white/10 text-slate-300">
                  {drafts.length} Draft{drafts.length === 1 ? "" : "s"}
                </span>
                <button
                  type="button"
                  disabled={bulkState.running || loadingDrafts || drafts.length === 0}
                  onClick={() => setBulkConfirm("ai-approve")}
                  className="px-3.5 py-1.5 rounded-full bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 ring-1 ring-emerald-500/30 text-xs font-semibold transition-colors disabled:opacity-40 disabled:hover:bg-emerald-500/15 cursor-pointer"
                >
                  {bulkState.running ? "Processing..." : "AI Approve All"}
                </button>
                <button
                  type="button"
                  disabled={bulkState.running || loadingDrafts || drafts.length === 0}
                  onClick={() => setBulkConfirm("skip-all")}
                  className="px-3.5 py-1.5 rounded-full bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 ring-1 ring-rose-500/30 text-xs font-semibold transition-colors disabled:opacity-40 disabled:hover:bg-rose-500/15 cursor-pointer"
                >
                  Skip All
                </button>
                <Link
                  href={`${adminBasePath()}/review`}
                  className="px-3.5 py-1.5 rounded-full bg-[#818cf8]/15 hover:bg-[#818cf8]/25 text-[#a5b4fc] ring-1 ring-[#818cf8]/30 text-xs font-semibold transition-colors"
                >
                  Open Full Reviewer ↗
                </Link>
              </div>
            </div>

            {/* Home-style search bar + status chips */}
            <div className="space-y-3">
              <div ref={reviewSearchRef} className="relative w-full">
                <div
                  className={`relative flex items-center w-full h-12 px-4 rounded-2xl bg-[#0f172a]/95 backdrop-blur-xl border-2 transition-all duration-200 shadow-lg ${
                    isReviewSearchOpen
                      ? "border-indigo-400 ring-4 ring-indigo-500/20 shadow-indigo-950/50"
                      : "border-indigo-500/40 hover:border-indigo-400/80 ring-1 ring-white/10 shadow-black/40"
                  }`}
                >
                  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.8} className="w-5 h-5 text-indigo-400 shrink-0 mr-3 pointer-events-none" aria-hidden>
                    <circle cx="9" cy="9" r="6" />
                    <path d="m14 14 3.5 3.5" strokeLinecap="round" />
                  </svg>
                  <input
                    type="text"
                    value={reviewSearchQuery}
                    onChange={(e) => {
                      setReviewSearchQuery(e.target.value);
                      if (reviewSeriesId) setReviewSeriesId("");
                      setIsReviewSearchOpen(true);
                    }}
                    onFocus={() => setIsReviewSearchOpen(true)}
                    placeholder="Cari judul series atau nama karakter di antrian draft..."
                    className="w-full bg-transparent text-sm text-white placeholder-slate-400 focus:outline-none font-medium"
                  />
                  {(reviewSearchQuery || reviewSeriesId) && (
                    <button
                      type="button"
                      onClick={() => {
                        setReviewSearchQuery("");
                        setReviewSeriesId("");
                      }}
                      className="p-1 rounded-full text-slate-400 hover:text-white hover:bg-white/10 transition cursor-pointer shrink-0"
                      aria-label="Clear draft search"
                    >
                      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={2} className="w-4 h-4">
                        <path d="M5 5l10 10M15 5L5 15" strokeLinecap="round" />
                      </svg>
                    </button>
                  )}
                </div>

                {isReviewSearchOpen && reviewSearchQuery.trim() && (
                  <div className="absolute top-full left-0 right-0 mt-2 p-2 bg-[#0d1424]/98 backdrop-blur-2xl rounded-2xl border-2 border-indigo-500/30 ring-1 ring-white/10 shadow-2xl shadow-black/80 z-50 max-h-72 overflow-y-auto divide-y divide-white/5">
                    <div className="px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      Filter berdasarkan series
                    </div>
                    {reviewSeriesSuggestions.length === 0 ? (
                      <div className="p-4 text-center text-xs text-slate-400">
                        Tidak ada judul series yang cocok; menampilkan hasil pencarian nama karakter.
                      </div>
                    ) : (
                      reviewSeriesSuggestions.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => {
                            setReviewSeriesId(m.id);
                            setReviewSearchQuery(m.title);
                            setIsReviewSearchOpen(false);
                          }}
                          className="w-full text-left px-3 py-2 rounded-xl flex items-center gap-3 hover:bg-white/[0.06] text-slate-200 transition-colors cursor-pointer"
                        >
                          {m.coverImage ? (
                            <Image
                              src={m.coverImage}
                              alt={m.title}
                              width={28}
                              height={40}
                              unoptimized
                              className="w-7 h-10 object-cover rounded bg-black/40 shrink-0 ring-1 ring-white/10"
                            />
                          ) : (
                            <div className="w-7 h-10 rounded bg-black/40 shrink-0 ring-1 ring-white/10" />
                          )}
                          <div className="flex-1 min-w-0">
                            <div className="text-xs font-semibold truncate">{m.title}</div>
                            <div className="text-[11px] text-slate-400">
                              {m.type || "MANHWA"} · {m.totalChapters} Ch.
                            </div>
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between flex-wrap gap-3">
                <div className="flex items-center gap-1.5 flex-wrap">
                  {[
                    { value: "PENDING,UNRESOLVED", label: "Pending & Unresolved" },
                    { value: "PENDING", label: "Pending" },
                    { value: "UNRESOLVED", label: "Unresolved" },
                    { value: "APPROVED", label: "Approved" },
                    { value: "REJECTED", label: "Rejected" },
                    { value: "", label: "All Status" },
                  ].map((opt) => (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() => setReviewStatusFilter(opt.value)}
                      className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-colors cursor-pointer ${
                        reviewStatusFilter === opt.value
                          ? "bg-indigo-500/20 text-[#a5b4fc] ring-1 ring-indigo-500/40"
                          : "bg-white/5 text-slate-400 ring-1 ring-white/10 hover:bg-white/10 hover:text-slate-200"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {activeReviewMedia && (
                  <button
                    type="button"
                    onClick={() => {
                      setReviewSeriesId("");
                      setReviewSearchQuery("");
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-sky-500/15 text-sky-300 ring-1 ring-sky-500/30 text-xs font-semibold hover:bg-sky-500/25 cursor-pointer"
                  >
                    <span>Series: {activeReviewMedia.title}</span>
                    <span aria-hidden>×</span>
                  </button>
                )}
              </div>
            </div>

            {bulkState.message && (
              <div className="rounded-xl px-4 py-3 text-xs font-medium bg-indigo-500/10 text-indigo-200 ring-1 ring-indigo-500/30">
                {bulkState.message}
              </div>
            )}

            {loadingDrafts ? (
              <div className="p-8 text-center text-xs text-slate-400">Loading drafts...</div>
            ) : drafts.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 rounded-xl bg-white/[0.02] ring-1 ring-white/10">
                No drafts match the current filter.
              </div>
            ) : (
              <ul className="rounded-xl bg-white/[0.02] ring-1 ring-white/10 divide-y divide-white/5 overflow-hidden">
                {drafts.map((d) => {
                  const busy = draftActionId === d.id || bulkState.running;
                  const statusStyle =
                    d.status === "APPROVED"
                      ? "bg-emerald-500/10 text-emerald-300 ring-emerald-500/30"
                      : d.status === "UNRESOLVED"
                      ? "bg-amber-500/10 text-amber-300 ring-amber-500/30"
                      : d.status === "REJECTED"
                      ? "bg-rose-500/10 text-rose-300 ring-rose-500/30"
                      : "bg-sky-500/10 text-sky-300 ring-sky-500/30";
                  return (
                    <li
                      key={d.id}
                      className="flex items-center gap-3 px-4 py-3 hover:bg-white/[0.04] transition-colors"
                    >
                      {d.media?.coverImage ? (
                        <Image
                          src={d.media.coverImage}
                          alt={d.media.title}
                          width={36}
                          height={52}
                          unoptimized
                          className="w-9 h-[52px] object-cover rounded-lg bg-black/30 shrink-0 ring-1 ring-white/10"
                        />
                      ) : (
                        <div className="w-9 h-[52px] rounded-lg bg-black/30 shrink-0 ring-1 ring-white/10" />
                      )}

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-white text-sm truncate">{d.characterName}</span>
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ring-1 ${statusStyle}`}>
                            {d.status}
                          </span>
                          {d.media?.title && (
                            <button
                              type="button"
                              onClick={() => {
                                setReviewSeriesId(d.mediaId);
                                setReviewSearchQuery(d.media?.title ?? "");
                              }}
                              className="px-2 py-0.5 rounded-full bg-white/5 hover:bg-white/10 text-[11px] font-medium text-slate-300 ring-1 ring-white/10 truncate max-w-[220px] cursor-pointer"
                            >
                              {d.media.title}
                            </button>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-1 flex items-center gap-1.5 flex-wrap">
                          {d.parsedJson && (
                            <span>
                              {d.parsedJson.descriptions?.length ?? 0} desc · {d.parsedJson.relationships?.length ?? 0} rel · {d.parsedJson.factions?.length ?? 0} faksi
                            </span>
                          )}
                          {d.unresolvedNames.length > 0 && (
                            <>
                              <span aria-hidden>•</span>
                              <span className="text-amber-400/90">
                                {d.unresolvedNames.length} unresolved: {d.unresolvedNames.slice(0, 3).join(", ")}
                                {d.unresolvedNames.length > 3 ? ` +${d.unresolvedNames.length - 3}` : ""}
                              </span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleApproveDraftInline(d)}
                          className="px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 ring-1 ring-emerald-500/30 text-[11px] font-semibold transition-colors disabled:opacity-40 cursor-pointer"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleSkipDraftInline(d)}
                          className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300 ring-1 ring-white/10 text-[11px] font-semibold transition-colors disabled:opacity-40 cursor-pointer"
                        >
                          Skip
                        </button>
                        <Link
                          href={`${adminBasePath()}/review?draftId=${encodeURIComponent(d.id)}`}
                          className="px-2.5 py-1 rounded-lg bg-[#818cf8]/15 hover:bg-[#818cf8]/25 text-[#a5b4fc] ring-1 ring-[#818cf8]/30 text-[11px] font-semibold transition-colors"
                        >
                          Review ↗
                        </Link>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        {activeTab === "health" && <AdminDataHealth />}

        {activeTab === "pages" && (
          <div className="space-y-6">
            <div>
              <h2 className="text-lg font-bold text-white">Site Pages</h2>
              <p className="text-xs text-slate-400">
                Edit static pages that are rendered on the public site. Changes go live as soon as
                you save.
              </p>
            </div>

            <div className="rounded-2xl bg-white/[0.03] p-5 ring-1 ring-white/10 space-y-4">
              <div className="flex items-center gap-2">
                {SITE_PAGE_SLUGS.map((slug) => (
                  <button
                    key={slug}
                    onClick={() => setPageSlug(slug)}
                    className={`px-4 py-1.5 rounded-full text-xs font-semibold capitalize transition-colors ${
                      pageSlug === slug
                        ? "bg-indigo-500/20 text-indigo-300 ring-1 ring-indigo-500/40"
                        : "bg-white/5 text-slate-400 ring-1 ring-white/10 hover:bg-white/10 hover:text-slate-200"
                    }`}
                  >
                    {slug}
                  </button>
                ))}
              </div>

              <div className="flex items-center justify-between flex-wrap gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-white capitalize">{pageSlug} page</h3>
                  <p className="text-xs text-slate-500">Shown at /{pageSlug}</p>
                </div>
                {pageStatus && (
                  <span
                    className={`text-xs rounded-full px-3 py-1 ring-1 ${
                      pageStatus.startsWith("Saved")
                        ? "text-emerald-300 bg-emerald-400/10 ring-emerald-400/25"
                        : "text-[#fda4af] bg-rose-400/10 ring-rose-400/25"
                    }`}
                  >
                    {pageStatus}
                  </span>
                )}
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Page title
                </label>
                <input
                  value={pageTitle}
                  onChange={(e) => setPageTitle(e.target.value)}
                  disabled={loadingPage}
                  className="w-full bg-black/30 border border-white/10 rounded-xl px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-[#818cf8] disabled:opacity-50"
                  placeholder="About Constella"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Content
                </label>
                <textarea
                  value={pageContent}
                  onChange={(e) => setPageContent(e.target.value)}
                  rows={16}
                  disabled={loadingPage}
                  className="w-full bg-black/30 border border-white/10 rounded-xl px-3 py-2 text-sm leading-relaxed text-slate-100 focus:outline-none focus:border-[#818cf8] disabled:opacity-50 resize-y"
                  placeholder="Write the page content here..."
                />
                <p className="text-[11px] text-slate-500">
                  Blank lines separate paragraphs. Plain text only.
                </p>
              </div>

              <div className="flex items-center gap-3">
                <button
                  onClick={handleSavePage}
                  disabled={savingPage || loadingPage}
                  className="rounded-full bg-[#6366f1] hover:bg-[#818cf8] disabled:opacity-50 disabled:hover:bg-[#6366f1] px-5 py-2 text-sm font-semibold text-white shadow-lg shadow-indigo-950/40 transition-colors"
                >
                  {savingPage ? "Saving..." : "Save page"}
                </button>
                <span className="text-xs text-slate-500">
                  {loadingPage
                    ? "Loading current content..."
                    : `Public /${pageSlug} updates on save.`}
                </span>
              </div>
            </div>
          </div>
        )}
      </main>

      {bulkConfirm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setBulkConfirm(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-[#0d1424] ring-1 ring-white/10 border-2 border-indigo-500/30 shadow-2xl shadow-black/80 p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-bold text-white">
              {bulkConfirm === "ai-approve" ? "AI Approve semua draft?" : "Skip semua draft?"}
            </h3>
            <p className="text-xs leading-relaxed text-slate-400">
              {bulkConfirm === "ai-approve" ? (
                <>
                  AI diberi full control atas {drafts.length} draft pada{" "}
                  {reviewSeriesId ? `series "${activeReviewMedia?.title ?? reviewSeriesId}"` : "semua series"}:
                  draft <span className="text-sky-300 font-semibold">PENDING</span> langsung di-approve ke graph
                  live, sedangkan{" "}
                  <span className="text-amber-300 font-semibold">UNRESOLVED</span> dicoba mapping ulang namanya
                  secara otomatis — nama yang tetap gagal dibuang dari draft, sisanya tetap di-approve.
                </>
              ) : (
                <>
                  Semua {drafts.length} draft pada{" "}
                  {reviewSeriesId ? `series "${activeReviewMedia?.title ?? reviewSeriesId}"` : "semua series"}{" "}
                  akan ditandai <span className="text-rose-300 font-semibold">REJECTED</span> dan keluar dari
                  antrian tanpa menulis apapun ke graph live.
                </>
              )}
            </p>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setBulkConfirm(null)}
                className="px-4 py-2 rounded-full bg-white/5 hover:bg-white/10 text-slate-300 ring-1 ring-white/10 text-xs font-semibold transition-colors cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => handleBulkReview(bulkConfirm)}
                className={`px-4 py-2 rounded-full text-xs font-semibold ring-1 transition-colors cursor-pointer ${
                  bulkConfirm === "ai-approve"
                    ? "bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 ring-emerald-500/40"
                    : "bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 ring-rose-500/40"
                }`}
              >
                {bulkConfirm === "ai-approve" ? "Ya, AI Approve All" : "Ya, Skip All"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
