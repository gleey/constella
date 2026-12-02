/**
 * Relation line routing.
 *
 * Only edges whose straight line would pass through another character node get
 * bent; a clean relation stays straight so the graph does not turn into a bow
 * tangle. The bend is aimed away from the blocking node(s) and mirrored per
 * direction so A→B and B→A split apart.
 */

export type Point = { x: number; y: number };

/** Node half-size + border + breathing room, in graph units. */
export const NODE_CLEARANCE = 42;

const CURVE_STEPS = 16;
const ENDPOINT_PROXIMITY = 28;

function pointToSegmentDist(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function minCurveClearance(
  a: Point,
  b: Point,
  nx: number,
  ny: number,
  bend: number,
  obstacles: Point[],
): number {
  if (obstacles.length === 0) return Infinity;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let minDist = Infinity;

  let prevX = a.x;
  let prevY = a.y;
  for (let i = 1; i <= CURVE_STEPS; i++) {
    const u = i / CURVE_STEPS;
    const offset = 2 * u * (1 - u) * bend;
    const curX = a.x + u * dx + offset * nx;
    const curY = a.y + u * dy + offset * ny;
    const segA = { x: prevX, y: prevY };
    const segB = { x: curX, y: curY };
    for (const p of obstacles) {
      const d = pointToSegmentDist(p, segA, segB);
      if (d < minDist) minDist = d;
    }
    prevX = curX;
    prevY = curY;
  }
  return minDist;
}

function fallbackSign(source: string, target: string): number {
  let h = 0;
  const pairKey = [source, target].sort().join("|");
  for (let i = 0; i < pairKey.length; i++) h = (h * 31 + pairKey.charCodeAt(i)) | 0;
  const pairSign = (h & 1) === 0 ? 1 : -1;
  const dirSign = source > target ? 1 : -1;
  return pairSign * dirSign;
}

export function edgeBend(
  source: string,
  target: string,
  positions: Map<string, Point>,
): number {
  const a = positions.get(source);
  const b = positions.get(target);
  if (!a || !b) return 0;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len < 1) return 0;
  const nx = -dy / len;
  const ny = dx / len;
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;

  const obstacles: Point[] = [];
  let straightBlocked = false;
  let sideSum = 0;
  for (const [id, p] of positions) {
    if (id === source || id === target) continue;
    // Ignore nodes sitting directly on top of either endpoint; no bend can route around them.
    if (Math.hypot(p.x - a.x, p.y - a.y) < ENDPOINT_PROXIMITY) continue;
    if (Math.hypot(p.x - b.x, p.y - b.y) < ENDPOINT_PROXIMITY) continue;
    obstacles.push(p);

    if (pointToSegmentDist(p, a, b) <= NODE_CLEARANCE) {
      straightBlocked = true;
      sideSum += Math.sign((p.x - mx) * nx + (p.y - my) * ny);
    }
  }

  if (!straightBlocked) return 0;

  const preferredSign = sideSum !== 0 ? -Math.sign(sideSum) : fallbackSign(source, target);
  const baseMag = Math.round(Math.max(85, Math.min(140, len * 0.3)));
  const rawMags = [baseMag, 125, 165, 215, 275, 350, 440, Math.round(len * 0.65)];
  const mags = Array.from(new Set(rawMags.filter((m) => m >= baseMag))).sort((x, y) => x - y);

  let bestBend = preferredSign * baseMag;
  let bestClearance = -1;

  for (const mag of mags) {
    for (const candidate of [preferredSign * mag, -preferredSign * mag]) {
      const clearance = minCurveClearance(a, b, nx, ny, candidate, obstacles);
      if (clearance >= NODE_CLEARANCE) return candidate;
      if (clearance > bestClearance) {
        bestClearance = clearance;
        bestBend = candidate;
      }
    }
  }

  return bestBend;
}
