/** Shared types matching the API response contract (PRD 4.D). */

export interface GraphFaction {
  id: string;
  name: string;
  colorHex: string | null;
}

export interface GraphNodeStatus {
  status: string;
  isSensitive: boolean;
}

export interface GraphNodeDescription {
  text: string;
  isSensitive: boolean;
  /** Provenance source(s) of this character's description ("fandom", "wikipedia", ...); null when unrecorded. */
  source?: string | null;
}

export interface GraphNodeFaction {
  factionId: string;
  isSensitive: boolean;
}

export interface GraphNode {
  id: string;
  name: string;
  imageUrl: string;
  debutChapter?: number;
  lastAppearanceChapter?: number | null;
  /** true = debutChapter is sourced; false = fabricated estimate, shown as unknown. */
  debutKnown?: boolean;
  /** true = this is the series protagonist (golden node, centered). */
  isProtagonist?: boolean;
  status: GraphNodeStatus | null;
  description: GraphNodeDescription | null;
  factions: GraphNodeFaction[];
}

export interface GraphEdgeRelationType {
  type: string;
  /** Must not be rendered until the reader reveals it. */
  isSensitive: boolean;
  /** Direction of the stored row this type came from (source → target). */
  source: string;
  target: string;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  /** Primary type shown on the line (specific lore type wins over generic). */
  relationType: string;
  /** All active relation types on this pair, incl. asymmetric directions. */
  relationTypes?: GraphEdgeRelationType[];
  /** True when at least one active type on this pair is sensitive. */
  isSensitive: boolean;
}

export interface GraphResponse {
  mediaId: string;
  chapter: number;
  totalChapters: number;
  factions: GraphFaction[];
  nodes: GraphNode[];
  edges: GraphEdge[];
  /** Stable protagonist for the whole series (null when there are no characters). */
  protagonistId?: string | null;
}
