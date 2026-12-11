import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";

function buildGenreVariants(q: string): string[] {
  const trimmed = q.trim();
  if (!trimmed) return [];
  const lower = trimmed.toLowerCase();
  const titleCased = lower.replace(/\b\w/g, (c) => c.toUpperCase());
  const smartTitle = lower.replace(/\b\w+/g, (w, idx) =>
    idx > 0 && (w === "of" || w === "the" || w === "and" || w === "in")
      ? w
      : w[0].toUpperCase() + w.slice(1),
  );
  return Array.from(new Set([trimmed, lower, trimmed.toUpperCase(), titleCased, smartTitle]));
}

function buildWhere(params: URLSearchParams): Prisma.MediaWhereInput {
  const q = (params.get("q") || "").trim();
  const type = (params.get("type") || "ALL").toUpperCase();
  const status = (params.get("status") || "ALL").toUpperCase();
  const rating = (params.get("rating") || "ALL").toUpperCase();
  const tier = (params.get("tier") || "ALL").toUpperCase();

  const andClauses: Prisma.MediaWhereInput[] = [];

  if (q) {
    const orClauses: Prisma.MediaWhereInput[] = [
      { title: { contains: q, mode: "insensitive" } },
      { genres: { hasSome: buildGenreVariants(q) } },
    ];
    const upperQ = q.toUpperCase();
    if (upperQ === "MANHWA" || upperQ === "MANGA" || upperQ === "MANHUA") {
      orClauses.push({ type: upperQ });
    }
    andClauses.push({ OR: orClauses });
  }

  if (type === "MANHWA" || type === "MANGA" || type === "MANHUA") {
    andClauses.push({ type });
  }

  if (status === "RELEASING" || status === "FINISHED" || status === "HIATUS" || status === "CANCELLED") {
    andClauses.push({ status });
  }

  if (rating === "SAFE") {
    andClauses.push({ contentRating: { not: "SUGGESTIVE_18" } });
  } else if (rating === "SUGGESTIVE_18") {
    andClauses.push({ contentRating: "SUGGESTIVE_18" });
  }

  if (tier === "TIER3" || tier === "READY") {
    andClauses.push({ relationships: { some: {} } });
  } else if (tier === "TIER2") {
    andClauses.push({
      characters: { some: {} },
      relationships: { none: {} },
    });
  } else if (tier === "TIER1") {
    andClauses.push({ characters: { none: {} } });
  }

  return andClauses.length > 0 ? { AND: andClauses } : {};
}

const BASE_SELECT = {
  id: true,
  anilistId: true,
  title: true,
  type: true,
  totalChapters: true,
  coverImage: true,
  chapterNumberingSource: true,
  countryOfOrigin: true,
  status: true,
  contentRating: true,
  genres: true,
} as const;

let genreCache: { genres: string[]; expiresAt: number } | null = null;

async function getPopularGenres(): Promise<string[]> {
  if (genreCache && Date.now() < genreCache.expiresAt) {
    return genreCache.genres;
  }
  const rows = await prisma.media.findMany({
    select: { genres: true },
    where: { contentRating: { not: "SUGGESTIVE_18" } },
  });
  const counts: Record<string, number> = {};
  for (const r of rows) {
    for (const g of r.genres || []) {
      counts[g] = (counts[g] || 0) + 1;
    }
  }
  const top = Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([name]) => name);
  const genres =
    top.length > 0
      ? top
      : ["Action", "Fantasy", "Murim", "Adventure", "Reincarnation", "Supernatural", "Tower", "Comedy"];
  genreCache = { genres, expiresAt: Date.now() + 5 * 60 * 1000 };
  return genres;
}

/**
 * GET /api/media — list media from catalog.
 *
 * Legacy mode (default): returns plain array for existing callers.
 * Featured mode (`?featured=1`): returns 20 SAFE Tier 3 showcase series.
 * Paginated mode (`?paginated=1`): returns `{ items, total, totalAll?, popularGenres? }`.
 */
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const headers = {
    "Cache-Control": "public, max-age=60, s-maxage=60, stale-while-revalidate=300",
  };

  if (searchParams.get("featured") === "1") {
    const pool = await prisma.media.findMany({
      where: {
        contentRating: { not: "SUGGESTIVE_18" },
        relationships: { some: {} },
      },
      select: {
        ...BASE_SELECT,
        _count: { select: { characters: true, relationships: true } },
      },
      orderBy: { relationships: { _count: "desc" } },
      take: 60,
    });
    const fallbackPool =
      pool.length >= 20
        ? []
        : await prisma.media.findMany({
            where: {
              contentRating: { not: "SUGGESTIVE_18" },
              id: { notIn: pool.map((m) => m.id) },
            },
            select: {
              ...BASE_SELECT,
              _count: { select: { characters: true, relationships: true } },
            },
            orderBy: { totalChapters: "desc" },
            take: 30,
          });
    const items = [...pool, ...fallbackPool].slice(0, 20).map(({ _count, ...m }) => ({
      ...m,
      characterCount: _count.characters,
      relationshipCount: _count.relationships,
    }));
    return NextResponse.json({ items }, { headers });
  }

  const where = buildWhere(searchParams);
  const limitRaw = searchParams.get("limit");
  const offsetRaw = searchParams.get("offset");

  const take =
    limitRaw && /^\d+$/.test(limitRaw)
      ? Math.min(200, Math.max(1, parseInt(limitRaw, 10)))
      : undefined;
  const skip =
    offsetRaw && /^\d+$/.test(offsetRaw)
      ? Math.max(0, parseInt(offsetRaw, 10))
      : undefined;

  if (searchParams.get("paginated") === "1") {
    const pageTake = take ?? 24;
    const pageSkip = skip ?? 0;
    const includeMeta = searchParams.get("meta") === "1";

    const [rows, total, totalAll, popularGenres] = await Promise.all([
      prisma.media.findMany({
        where,
        select: {
          ...BASE_SELECT,
          _count: { select: { characters: true, relationships: true } },
        },
        orderBy: [{ relationships: { _count: "desc" } }, { title: "asc" }],
        take: pageTake,
        skip: pageSkip,
      }),
      prisma.media.count({ where }),
      includeMeta ? prisma.media.count() : Promise.resolve(undefined),
      includeMeta ? getPopularGenres() : Promise.resolve(undefined),
    ]);

    const items = rows.map(({ _count, ...m }) => ({
      ...m,
      characterCount: _count.characters,
      relationshipCount: _count.relationships,
    }));

    return NextResponse.json(
      {
        items,
        total,
        ...(totalAll !== undefined ? { totalAll } : {}),
        ...(popularGenres !== undefined ? { popularGenres } : {}),
      },
      { headers },
    );
  }

  const media = await prisma.media.findMany({
    where,
    select: BASE_SELECT,
    orderBy: { title: "asc" },
    // Legacy callers (admin drawer) need the whole catalog, but an unbounded
    // findMany would return every row on any stray request. Cap at 2000.
    take: Math.min(take ?? 2000, 2000),
    ...(skip !== undefined ? { skip } : {}),
  });

  return NextResponse.json(media, { headers });
}
