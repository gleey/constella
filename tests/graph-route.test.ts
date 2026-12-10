/**
 * Direct route contract tests for GET /api/media/[mediaId]/graph.
 *
 * Calls the real route handler (not a reimplementation) to lock:
 *  1. Strict `chapter` validation: 1.5, 1e2, Infinity, NaN, 0, negative,
 *     decimals and out-of-range values all return HTTP 400.
 *  2. Zero-spoiler last-appearance: a node's `lastAppearanceChapter` is never
 *     greater than the requested chapter.
 *
 * Run: npx tsx tests/graph-route.test.ts
 */
import "dotenv/config";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { GET } from "../src/app/api/media/[mediaId]/graph/route";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL! });
const prisma = new PrismaClient({ adapter });

const call = (mediaId: string, chapter: string) =>
  GET(new NextRequest(`http://localhost/api/media/${mediaId}/graph?chapter=${encodeURIComponent(chapter)}`), {
    params: Promise.resolve({ mediaId }),
  });

let failures = 0;
const check = async (label: string, fn: () => Promise<void>) => {
  try {
    await fn();
    console.log(`  PASS ${label}`);
  } catch (err) {
    failures++;
    console.error(`  FAIL ${label}:`, (err as Error).message);
  }
};

async function main() {
  // Pick the media with the worst future last-appearance spread (Book Eater:
  // total 114 ch but wiki-sourced lastAppearanceChapter up to 292) so the
  // clamp is actually exercised; fall back to any graph-ready media.
  const media =
    (await prisma.media.findFirst({
      where: { title: { contains: "Book Eater", mode: "insensitive" } },
      select: { id: true, title: true, totalChapters: true },
    })) ??
    (await prisma.media.findFirst({
      where: { characters: { some: { lastAppearanceChapter: { not: null } } } },
      select: { id: true, title: true, totalChapters: true },
    }));
  assert(media, "No media found for route test");
  console.log(`Route test against "${media.title}" (${media.totalChapters} chapters)`);

  console.log("--- 1: strict chapter validation ---");
  for (const bad of ["1.5", "1e2", "Infinity", "NaN", "0", "-3", "abc", `${media.totalChapters + 1}`]) {
    await check(`?chapter=${bad} → 400`, async () => {
      const res = await call(media.id, bad);
      assert.equal(res.status, 400, `expected 400, got ${res.status}`);
    });
  }
  for (const good of ["1", `${media.totalChapters}`]) {
    await check(`?chapter=${good} → 200`, async () => {
      const res = await call(media.id, good);
      assert.equal(res.status, 200, `expected 200, got ${res.status}`);
    });
  }

  console.log("--- 2: lastAppearanceChapter never in the future ---");
  const chapters = [1, Math.ceil(media.totalChapters / 3), Math.ceil(media.totalChapters / 2), media.totalChapters];
  for (const chapter of Array.from(new Set(chapters))) {
    await check(`ch${chapter}: every node lastAppearanceChapter <= chapter`, async () => {
      const res = await call(media.id, String(chapter));
      assert.equal(res.status, 200);
      const body = (await res.json()) as {
        nodes: { name: string; lastAppearanceChapter: number | null }[];
      };
      for (const node of body.nodes) {
        if (node.lastAppearanceChapter === null) continue;
        assert.ok(
          node.lastAppearanceChapter <= chapter,
          `${node.name} leaked lastAppearanceChapter ${node.lastAppearanceChapter} at ch${chapter}`,
        );
      }
    });
  }

  console.log("--- 3: no temporal metadata in payload ---");
  await check("payload has no validFrom/validUntil/introducedAtChapter keys", async () => {
    const res = await call(media.id, "1");
    const raw = await res.text();
    for (const key of ["validFrom", "validUntil", "introducedAtChapter"]) {
      assert.ok(!raw.includes(`"${key}"`), `payload leaked ${key}`);
    }
  });

  console.log("--- 4: unknown pairs do not expose a revealed type ---");
  await check("no edge labelled Unknown carries a concrete relationType", async () => {
    const res = await call(media.id, "1");
    const body = (await res.json()) as {
      edges: { relationType: string; relationTypes: string[] }[];
    };
    for (const edge of body.edges) {
      if (!/^unknown$/i.test(edge.relationType)) continue;
      assert.equal(edge.relationTypes.length, 1, `Unknown edge carries extra types: ${edge.relationTypes.join(", ")}`);
    }
  });

  console.log("--- 5: edges reference existing nodes ---");
  await check("no dangling edges", async () => {
    const res = await call(media.id, String(Math.ceil(media.totalChapters / 2)));
    const body = (await res.json()) as {
      nodes: { id: string }[];
      edges: { source: string; target: string }[];
    };
    const ids = new Set(body.nodes.map((n) => n.id));
    for (const edge of body.edges) {
      assert.ok(ids.has(edge.source), `dangling source ${edge.source}`);
      assert.ok(ids.has(edge.target), `dangling target ${edge.target}`);
    }
  });

  console.log(`\ngraph-route: ${failures} failed`);
  process.exit(failures > 0 ? 1 : 0);
}

main().finally(() => prisma.$disconnect());
