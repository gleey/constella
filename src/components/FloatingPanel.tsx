"use client";

import Image from "next/image";
import type { GraphNode, GraphEdge, GraphFaction } from "@/lib/types";
import { relationCategoryColor, relationTypesFor } from "@/lib/relations";
import SpoilerToggle from "./SpoilerToggle";

const SOURCE_LABELS: Record<string, string> = {
  fandom: "Fandom wiki",
  wikipedia: "Wikipedia",
  kitsu: "Kitsu",
  synthesis: "AI summary",
  legacy: "Legacy data",
};

interface FloatingPanelProps {
  node: GraphNode | null;
  chapter: number;
  allNodes: GraphNode[];
  allEdges: GraphEdge[];
  factions?: GraphFaction[];
  onClose: () => void;
  onFocusNode?: (nodeId: string) => void;
}

export default function FloatingPanel({
  node,
  chapter,
  allNodes,
  allEdges,
  factions = [],
  onClose,
  onFocusNode,
}: FloatingPanelProps) {
  if (!node) return null;

  const factionMap = new Map(factions.map((f) => [f.id, f]));
  // Sensitive memberships never drive the accent colour or the fallback label.
  const primaryFactionId = node.factions?.find((f) => !f.isSensitive)?.factionId;
  const primaryFaction = primaryFactionId ? factionMap.get(primaryFactionId) : null;
  const factionColor = primaryFaction?.colorHex || "#818cf8";

  // Find all active relationships touching this character up to chapter N
  const nodeMap = new Map(allNodes.map((n) => [n.id, n]));
  const connectedEdges = allEdges.filter(
    (e) => e.source === node.id || e.target === node.id,
  );

  const relationships = connectedEdges
    .map((edge) => {
      const isSource = edge.source === node.id;
      const partnerId = isSource ? edge.target : edge.source;
      const partner = nodeMap.get(partnerId);
      return {
        edge,
        isSource,
        partner,
      };
    })
    .filter((r) => r.partner !== undefined);

  return (
    <div className="fixed inset-x-0 bottom-0 sm:absolute sm:inset-x-auto sm:bottom-auto sm:top-4 sm:right-4 z-40 w-full sm:w-96 sm:max-w-[calc(100vw-2rem)] max-h-[44dvh] sm:max-h-[calc(100vh-6rem)] bg-[#0d1322]/95 backdrop-blur-2xl ring-1 ring-white/10 rounded-t-2xl sm:rounded-2xl shadow-2xl shadow-black/50 overflow-hidden flex flex-col animate-fade-in sm:animate-slide-in-right text-slate-200 pb-[env(safe-area-inset-bottom)] sm:pb-0">
      {/* Faction accent bar */}
      <div
        className="h-0.5 w-full shrink-0"
        style={{ backgroundColor: factionColor }}
        aria-hidden
      />

      {/* Header with avatar & status */}
      <div className="relative p-4 pb-3 sm:p-5 sm:pb-4 border-b border-white/5">
        <button
          onClick={onClose}
          className="absolute top-3 right-3 w-8 h-8 rounded-full bg-white/5 hover:bg-white/10 text-slate-400 hover:text-white flex items-center justify-center ring-1 ring-white/10 transition-colors z-10 cursor-pointer"
          aria-label="Close panel"
        >
          <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={2} className="w-3.5 h-3.5">
            <path d="M5 5l10 10M15 5L5 15" strokeLinecap="round" />
          </svg>
        </button>

        <div className="flex items-start gap-4">
          <div
            className="relative w-14 h-14 sm:w-16 sm:h-16 rounded-2xl overflow-hidden bg-[#161f30] shrink-0 shadow-lg shadow-black/40"
            style={{ boxShadow: `0 0 0 2px ${factionColor}55` }}
          >
            {node.imageUrl ? (
              <Image
                src={node.imageUrl}
                alt={node.name}
                fill
                className="object-cover"
                unoptimized
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-xl font-bold text-[#a5b4fc]">
                {node.name.slice(0, 2).toUpperCase()}
              </div>
            )}
          </div>

          <div className="flex-1 min-w-0 pr-6 space-y-1.5">
            <h2 className="text-lg font-bold text-white tracking-tight truncate">
              {node.name}
            </h2>

            {/* Debut chapter badge & Last appearance */}
            {node.debutKnown === false ? (
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-slate-500/10 text-slate-300 ring-1 ring-dashed ring-slate-500/40">
                  Debut: unknown
                </span>
                {node.lastAppearanceChapter && (
                  <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-amber-500/10 text-amber-300 ring-1 ring-amber-500/25">
                    Last Appeared: Chapter {node.lastAppearanceChapter}
                  </span>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-1.5 flex-wrap">
                {node.debutChapter && (
                  <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-sky-500/10 text-sky-300 ring-1 ring-sky-500/25">
                    First Appeared: Chapter {node.debutChapter}
                  </span>
                )}
                {node.lastAppearanceChapter && (
                  <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-amber-500/10 text-amber-300 ring-1 ring-amber-500/25">
                    Last Appeared: Chapter {node.lastAppearanceChapter}
                  </span>
                )}
              </div>
            )}

            {/* Status pill */}
            {node.status && (
              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-400 font-medium">Status:</span>
                {node.status.isSensitive ? (
                  <SpoilerToggle
                    isSensitive={true}
                    content={
                      <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-rose-500/10 text-rose-300 ring-1 ring-rose-500/30">
                        {node.status.status}
                      </span>
                    }
                    placeholder="Status hidden (spoiler)"
                    resetKey={chapter}
                  />
                ) : (
                  <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-emerald-500/10 text-emerald-300 ring-1 ring-emerald-500/30">
                    {node.status.status}
                  </span>
                )}
              </div>
            )}

            {/* Primary faction badge */}
            {primaryFaction && (
              <div className="flex items-center gap-1.5">
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: factionColor }}
                />
                <span className="text-xs font-medium text-slate-300 truncate">
                  {primaryFaction.name}
                </span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Scrollable content body */}
      <div className="flex-1 overflow-y-auto overscroll-contain p-4 space-y-4 sm:p-5 sm:space-y-5">
        {/* Description section */}
        <div>
          <h3 className="text-[11px] font-bold text-[#a5b4fc] uppercase tracking-wider mb-2 flex items-center justify-between">
            <span>About this character</span>
            <span className="text-[10px] text-slate-500 font-normal normal-case tracking-normal">
              As of chapter {chapter}
            </span>
          </h3>

          <div className="bg-[#0A0B0D]/70 p-3.5 rounded-xl ring-1 ring-white/5 text-sm text-slate-300 leading-relaxed">
            {/* Embedded debut reference inside description box */}
            {node.debutKnown === false ? (
              <div className="mb-2.5 pb-2.5 border-b border-white/5 text-[11px] text-slate-400 flex items-center justify-between">
                <span>First appearance:</span>
                <span className="font-semibold text-slate-400">
                  Debut unknown
                </span>
              </div>
            ) : (
              node.debutChapter && (
                <div className="mb-2.5 pb-2.5 border-b border-white/5 text-[11px] text-slate-400 flex items-center justify-between">
                  <span>First appearance:</span>
                  <span className="font-semibold text-sky-300">
                    Chapter {node.debutChapter}
                  </span>
                </div>
              )
            )}

            {node.lastAppearanceChapter && (
              <div className="mb-2.5 pb-2.5 border-b border-white/5 text-[11px] text-slate-400 flex items-center justify-between">
                <span>Last appearance:</span>
                <span className="font-semibold text-amber-300">
                  Chapter {node.lastAppearanceChapter}
                </span>
              </div>
            )}

            {node.description ? (
              <div>
                <div className="flex items-center justify-between text-[11px] text-slate-400 mb-2 pb-1.5 border-b border-white/5">
                  <span className="flex items-center gap-1.5 text-slate-300">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
                    Story so far — chapter {chapter}
                  </span>
                  {node.description.isSensitive && (
                    <span className="px-1.5 py-0.5 rounded text-[10px] bg-amber-500/10 text-amber-300 ring-1 ring-amber-500/30 font-semibold">
                      Spoiler
                    </span>
                  )}
                </div>
                {node.description.isSensitive ? (
                  <SpoilerToggle
                    isSensitive={true}
                    content={node.description.text}
                    placeholder="Hidden to avoid spoilers — tap to reveal"
                    resetKey={chapter}
                  />
                ) : (
                  <p className="text-slate-200 leading-relaxed">{node.description.text}</p>
                )}
                {node.description.source && (
                  <p className="mt-1.5 text-[10px] text-slate-500">
                    Source:{" "}
                    {node.description.source
                      .split(" + ")
                      .map((s) => SOURCE_LABELS[s] ?? s)
                      .join(" + ")}
                  </p>
                )}
              </div>
            ) : (
              <p className="text-xs italic text-slate-400">
                No public bio available at this chapter.
              </p>
            )}
          </div>
        </div>

        {/* Factions section */}
        {node.factions.length > 0 && (
          <div>
            <h3 className="text-[11px] font-bold text-[#a5b4fc] uppercase tracking-wider mb-2">
              Groups at chapter {chapter}
            </h3>
            <div className="flex flex-wrap gap-1.5">
              {node.factions.map((nf) => {
                const fac = factionMap.get(nf.factionId);
                if (!fac) return null;
                return (
                  <span
                    key={nf.factionId}
                    className="px-2.5 py-1 rounded-lg text-xs font-medium bg-white/5 ring-1 ring-white/10 text-slate-200 flex items-center gap-1.5"
                  >
                    <span
                      className="w-2 h-2 rounded-full"
                      style={{ backgroundColor: nf.isSensitive ? "#475569" : fac.colorHex || "#818cf8" }}
                    />
                    <SpoilerToggle
                      isSensitive={nf.isSensitive}
                      resetKey={chapter}
                      placeholder="Sensitive group"
                    >
                      {fac.name}
                    </SpoilerToggle>
                  </span>
                );
              })}
            </div>
          </div>
        )}

        {/* Relationships section */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-[11px] font-bold text-[#a5b4fc] uppercase tracking-wider">
              Relationships ({relationships.length})
            </h3>
            <span className="text-[10px] text-slate-500">
              As of chapter {chapter}
            </span>
          </div>

          {relationships.length === 0 ? (
            <div className="p-4 bg-[#0A0B0D]/70 rounded-xl ring-1 ring-white/5 text-center">
              <p className="text-xs text-slate-400">
                No relationships known at this chapter.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {relationships.map(({ edge, partner }) => {
                if (!partner) return null;
                const pFacId = partner.factions?.find((f) => !f.isSensitive)?.factionId;
                const pFac = pFacId ? factionMap.get(pFacId) : null;

                return (
                  <div
                    key={edge.id}
                    className="w-full group p-2.5 bg-[#0A0B0D]/70 hover:bg-white/5 ring-1 ring-white/5 hover:ring-indigo-500/50 rounded-xl transition-all flex items-center justify-between gap-3 text-left"
                  >
                    <button
                      type="button"
                      onClick={() => onFocusNode?.(partner.id)}
                      className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer rounded-lg focus:outline-none focus-visible:ring-1 focus-visible:ring-indigo-500/60"
                    >
                      <div className="relative w-8 h-8 rounded-full overflow-hidden ring-1 ring-white/10 bg-[#161f30] shrink-0">
                        {partner.imageUrl ? (
                          <Image
                            src={partner.imageUrl}
                            alt={partner.name}
                            fill
                            className="object-cover"
                            unoptimized
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-xs font-bold text-[#a5b4fc]">
                            {partner.name[0]}
                          </div>
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-white group-hover:text-[#a5b4fc] transition-colors truncate">
                          {partner.name}
                        </p>
                        {pFac && (
                          <p className="text-[10px] text-slate-400 truncate">
                            {pFac.name}
                          </p>
                        )}
                      </div>
                    </button>

                    <div className="shrink-0 text-right space-y-1">
                      {relationTypesFor(edge, node.id).map((rel, relIndex) => (
                        <span
                          key={`${rel.type}-${rel.isSensitive}-${relIndex}`}
                          className="block px-2 py-0.5 rounded-md text-[11px] font-semibold"
                          style={{
                            backgroundColor: `${rel.isSensitive ? "#94a3b8" : relationCategoryColor(rel.type)}1f`,
                            color: rel.isSensitive ? "#cbd5e1" : relationCategoryColor(rel.type),
                            boxShadow: `inset 0 0 0 1px ${rel.isSensitive ? "#94a3b8" : relationCategoryColor(rel.type)}44`,
                          }}
                        >
                          <SpoilerToggle
                            isSensitive={rel.isSensitive}
                            resetKey={chapter}
                            placeholder="Sensitive relation"
                          >
                            {rel.type}
                          </SpoilerToggle>
                        </span>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Footer hints */}
      <div className="px-4 py-2.5 bg-[#0A0B0D]/80 border-t border-white/5 text-[10px] text-slate-500 flex items-center justify-between">
        <span>Tap a relationship to focus that character</span>
        <span className="hidden sm:inline">
          <kbd className="px-1.5 py-0.5 rounded bg-white/5 ring-1 ring-white/10 font-mono text-[9px] text-slate-400">
            Esc
          </kbd>{" "}
          to close
        </span>
      </div>
    </div>
  );
}
