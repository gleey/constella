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
import { relationViewFor } from "../src/lib/relations";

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
      edges: {
        source: string;
        target: string;
        relationType: string;
        relationTypes: { type: string; source: string; target: string }[];
      }[];
    };
    for (const edge of body.edges) {
      if (!/^unknown$/i.test(edge.relationType)) continue;
      assert.ok(
        edge.relationTypes.every((t) => /^unknown$/i.test(t.type)),
        `Unknown edge carries a concrete type: ${edge.relationTypes.map((t) => t.type).join(", ")}`,
      );
      assert.ok(
        edge.relationTypes.every(
          (t) =>
            (t.source === edge.source && t.target === edge.target) ||
            (t.source === edge.target && t.target === edge.source),
        ),
        "Unknown edge type lost its direction",
      );
    }
  });

  console.log("--- 5: edges reference existing nodes ---");
  await check("no dangling edges", async () => {
    const res = await call(media.id, String(Math.ceil(media.totalChapters / 2)));
    const body = (await res.json()) as {
      nodes: { id: string }[];
      edges: {
        source: string;
        target: string;
        relationTypes: { source: string; target: string }[];
      }[];
    };
    const ids = new Set(body.nodes.map((n) => n.id));
    for (const edge of body.edges) {
      assert.ok(ids.has(edge.source), `dangling source ${edge.source}`);
      assert.ok(ids.has(edge.target), `dangling target ${edge.target}`);
      for (const rel of edge.relationTypes) {
        assert.ok(ids.has(rel.source), `dangling relation source ${rel.source}`);
        assert.ok(ids.has(rel.target), `dangling relation target ${rel.target}`);
      }
    }
  });

  console.log("--- 6: mixed sensitive pairs keep per-type flags ---");
  const mixed = await prisma.$queryRaw<
    { mediaId: string; chapter: number; source: string; target: string }[]
  >`
    SELECT r1."mediaId" AS "mediaId",
           GREATEST(r1."validFrom", r2."validFrom") AS chapter,
           r1."sourceCharacterId" AS source,
           r1."targetCharacterId" AS target
    FROM "Relationship" r1
    JOIN "Relationship" r2
      ON r2."mediaId" = r1."mediaId"
     AND r2."isSensitive" = false
     AND ((r2."sourceCharacterId" = r1."sourceCharacterId" AND r2."targetCharacterId" = r1."targetCharacterId")
       OR (r2."sourceCharacterId" = r1."targetCharacterId" AND r2."targetCharacterId" = r1."sourceCharacterId"))
    JOIN "Media" m ON m.id = r1."mediaId"
    WHERE r1."isSensitive" = true
      AND r1."validFrom" >= 1 AND r2."validFrom" >= 1
      AND (r1."validUntil" IS NULL OR r1."validUntil" > GREATEST(r1."validFrom", r2."validFrom"))
      AND (r2."validUntil" IS NULL OR r2."validUntil" > GREATEST(r1."validFrom", r2."validFrom"))
      AND GREATEST(r1."validFrom", r2."validFrom") <= m."totalChapters"
      AND (r1."sourceCharacterId" = LEAST(r1."sourceCharacterId", r1."targetCharacterId"))
    LIMIT 1
  `;
  if (mixed.length === 0) {
    console.log("  SKIP no mixed sensitive pair in database");
  } else {
    const fixture = mixed[0];
    await check(`mixed pair is flagged sensitive with distinguishable types`, async () => {
      const res = await call(fixture.mediaId, String(fixture.chapter));
      assert.equal(res.status, 200);
      const body = (await res.json()) as {
        edges: {
          source: string;
          target: string;
          isSensitive: boolean;
          relationTypes: { type: string; isSensitive: boolean }[];
        }[];
      };
      const edge = body.edges.find(
        (e) =>
          (e.source === fixture.source && e.target === fixture.target) ||
          (e.source === fixture.target && e.target === fixture.source),
      );
      assert.ok(edge, `mixed pair missing at ch${fixture.chapter}`);
      assert.equal(edge.isSensitive, true, "mixed pair not flagged sensitive");
      assert.ok(edge.relationTypes.some((t) => t.isSensitive), "no sensitive type preserved");
      assert.ok(edge.relationTypes.some((t) => !t.isSensitive), "no visible type preserved");
    });
  }

  console.log("--- 7: one-way Wife reads as Husband from Kiriko's side ---");
  const boys = await prisma.media.findFirst({
    where: { title: { contains: "20th Century Boys", mode: "insensitive" } },
    select: { id: true, totalChapters: true },
  });
  const tomodachi = boys
    ? await prisma.character.findFirst({
        where: { mediaId: boys.id, name: "Tomodachi" },
        select: { id: true },
      })
    : null;
  const kiriko = boys
    ? await prisma.character.findFirst({
        where: { mediaId: boys.id, name: "Kiriko Endou" },
        select: { id: true },
      })
    : null;
  if (!boys || !tomodachi || !kiriko) {
    console.log("  SKIP 20th Century Boys fixture not in database");
  } else {
    await check("Tomodachi sees Wife, Kiriko sees Husband with flipped arrow", async () => {
      // Chapter 129: Tomodachi→Kiriko "Wife" is active; Kiriko's own row is
      // still the sensitive Unknown placeholder that starts at chapter 130
      // as "Ex-husband", and Tomodachi dies at 133.
      const res = await call(boys.id, "129");
      assert.equal(res.status, 200);
      const body = (await res.json()) as {
        edges: {
          source: string;
          target: string;
          relationType: string;
          isSensitive: boolean;
          relationTypes: { type: string; isSensitive: boolean; source: string; target: string }[];
        }[];
      };
      const edge = body.edges.find(
        (e) =>
          (e.source === tomodachi.id && e.target === kiriko.id) ||
          (e.source === kiriko.id && e.target === tomodachi.id),
      );
      assert.ok(edge, "Tomodachi/Kiriko edge missing");
      assert.ok(
        edge.relationTypes.some(
          (t) => t.type === "Wife" && t.source === tomodachi.id && t.target === kiriko.id,
        ),
        `Wife direction missing: ${JSON.stringify(edge.relationTypes)}`,
      );
      assert.deepEqual(relationViewFor(edge, tomodachi.id), {
        label: "Wife",
        flipped: edge.target === tomodachi.id,
        isSensitive: relationViewFor(edge, tomodachi.id).isSensitive,
      });
      assert.equal(relationViewFor(edge, tomodachi.id).label, "Wife");
      assert.equal(relationViewFor(edge, kiriko.id).label, "Husband");
      assert.equal(relationViewFor(edge, kiriko.id).flipped, edge.target === kiriko.id);
    });
  }

  console.log(`\ngraph-route: ${failures} failed`);
  process.exit(failures > 0 ? 1 : 0);
}

main().finally(() => prisma.$disconnect());
