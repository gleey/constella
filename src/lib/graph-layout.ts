import type { Core, NodeCollection } from "cytoscape";

/**
 * Characters the initial viewport should frame. When the chapter has any
 * connected characters, frame only those so isolated cast parked in the grid
 * doesn't shrink the relation network to a corner. Fall back to all characters
 * when no relation exists yet. Pass includeIsolated for the explicit overview.
 */
export function graphFocusNodes(cy: Core, includeIsolated = false): NodeCollection {
  const characters = cy.nodes("[?isCharacter]");
  if (includeIsolated) return characters;
  const connected = characters.filter((node) => node.degree(false) > 0);
  return connected.length ? connected : characters;
}

/** Recompute from the active chapter's edges; keep isolated cast outside the network. */
export function layoutChapterGraph(cy: Core, protagonistId: string | null): void {
  const characters = cy.nodes("[?isCharacter]");
  const connected = characters.filter((node) => node.degree(false) > 0);
  const isolated = characters.difference(connected).sort((a, b) =>
    String(a.data("label")).localeCompare(String(b.data("label")))
  );
  cy.nodes("[?isZoneLabel]").remove();
  if (connected.length) {
    connected.union(connected.connectedEdges()).layout({
      name: "cose",
      animate: false,
      randomize: false,
      fit: false,
      nodeDimensionsIncludeLabels: true,
      nodeRepulsion: () => 26000,
      idealEdgeLength: () => 210,
      edgeElasticity: () => 120,
      gravity: 0.4,
      componentSpacing: 220,
      nodeOverlap: 45,
      numIter: 800,
    }).run();
    const anchor = protagonistId ? connected.getElementById(protagonistId) : connected.first();
    const origin = ((anchor.length ? anchor : connected.first()).nodes().first()).position();
    const offset = { x: origin.x, y: origin.y };
    connected.forEach((node) => {
      const p = node.position();
      node.position({ x: p.x - offset.x, y: p.y - offset.y });
    });
  }
  // Isolated cast: compact grid so the graph doesn't balloon outward.
  const CELL_X = 118;
  const CELL_Y = 104;
  const bounds = connected.length ? connected.boundingBox({ includeLabels: true }) : null;
  const columns = Math.max(1, Math.ceil(Math.sqrt(isolated.length)));
  const startX = bounds ? bounds.x2 + 160 : 0;
  const startY = bounds ? bounds.y1 : 0;
  isolated.forEach((node, index) => {
    node.position({ x: startX + (index % columns) * CELL_X, y: startY + Math.floor(index / columns) * CELL_Y });
  });
  if (isolated.length) {
    cy.add({ data: { id: "__isolated_label__", label: "No relations at this chapter", isZoneLabel: true }, position: { x: startX + ((columns - 1) * CELL_X) / 2, y: startY - 70 } });
  }
}
