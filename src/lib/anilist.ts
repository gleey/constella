/**
 * AniList GraphQL API client.
 * PRD 4.C step 1: search title, fetch media + characters.
 */

import { cacheGet, cacheSet } from "./api-cache";

const ANILIST_URL = "https://graphql.anilist.co";

// ponytail: no auth — AniList public endpoint has rate limit ~90 req/min.
// Add client credentials when rate limit becomes an issue.

const ANILIST_CACHE_TTL = 6 * 60 * 60 * 1000; // 6 hours

// Stay under AniList's ~90 req/min public limit even when a batch scans many
// series with no characters to enrich. A 429 sets a shared cooldown so queued
// calls do not keep hammering the API (observed bursts of 45+ failures).
const ANILIST_MIN_INTERVAL_MS = 700;
const ANILIST_MAX_ATTEMPTS = 4;
const ANILIST_MAX_BACKOFF_MS = 30_000;
const ANILIST_MAX_RETRY_AFTER_MS = 120_000;
let anilistNextSlotAt = 0;
let anilistCooldownUntil = 0;
let anilistSlotChain: Promise<void> = Promise.resolve();

function reserveAniListSlot(): Promise<void> {
  const run = anilistSlotChain.then(async () => {
    const delay = Math.max(anilistNextSlotAt, anilistCooldownUntil) - Date.now();
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    anilistNextSlotAt = Date.now() + ANILIST_MIN_INTERVAL_MS;
  });
  anilistSlotChain = run.catch(() => undefined);
  return run;
}

/** Parse a Retry-After header (seconds or HTTP date) into a bounded delay. */
export function parseRetryAfterMs(value: string | null): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) {
    return Math.min(Number(trimmed) * 1000, ANILIST_MAX_RETRY_AFTER_MS);
  }
  const timestamp = Date.parse(trimmed);
  if (Number.isNaN(timestamp)) return null;
  return Math.max(0, Math.min(timestamp - Date.now(), ANILIST_MAX_RETRY_AFTER_MS));
}

interface AniListMedia {
  id: number;
  title: { romaji: string; english: string | null; native: string | null };
  coverImage: { extraLarge?: string | null; large: string; medium?: string | null };
  bannerImage?: string | null;
  chapters: number | null;
  countryOfOrigin: string;
  format: string; // MANGA, MANHWA, etc.
  status?: string | null;
  isAdult?: boolean | null;
  genres?: string[] | null;
  description?: string | null;
  synonyms?: string[];
  relations?: {
    edges: {
      relationType?: string | null;
      node: {
        id: number;
        title: { romaji: string; english: string | null };
        coverImage: { large: string };
      };
    }[];
  };
  characters?: {
    edges: AniListCharacterEdge[];
  };
}

interface AniListCharacterEdge {
  role?: string;
  node: {
    id: number;
    name: { full: string; native?: string | null; alternative?: string[]; alternativeSpoiler?: string[] };
    image: { large?: string | null; medium?: string | null };
  };
}

function toCharacterDetail(edge: AniListCharacterEdge): CharacterDetail {
  const c = edge.node;
  const aliasSet = new Set<string>();
  if (c.name.native) aliasSet.add(c.name.native);
  (c.name.alternative || []).forEach((a) => a && aliasSet.add(a.trim()));
  (c.name.alternativeSpoiler || []).forEach((a) => a && aliasSet.add(a.trim()));

  // Ignore default silhouette placeholder image from AniList
  const rawImg = c.image.large || c.image.medium || "";
  const validImg = rawImg.includes("default.jpg") ? "" : rawImg;

  return {
    anilistId: c.id,
    name: c.name.full,
    nativeName: c.name.native || null,
    aliases: Array.from(aliasSet),
    imageUrl: validImg,
    role: edge.role || "SUPPORTING",
  };
}

export interface SearchResult {
  id: number;
  title: string;
  englishTitle: string | null;
  romajiTitle: string;
  nativeTitle: string | null;
  coverImage: string;
  chapters: number | null;
  countryOfOrigin: string;
  format: string;
  status: string;
  contentRating: "SAFE" | "SUGGESTIVE_18";
  genres: string[];
  synonyms: string[];
}

export function determineContentRating(
  isAdult?: boolean | null,
  genres?: string[] | null,
): "SAFE" | "SUGGESTIVE_18" {
  if (isAdult) return "SUGGESTIVE_18";
  if (genres && genres.length > 0) {
    const adultGenres = ["ecchi", "hentai", "erotica"];
    if (genres.some((g) => adultGenres.includes(g.toLowerCase()))) {
      return "SUGGESTIVE_18";
    }
  }
  return "SAFE";
}

export function normalizeMediaStatus(
  status?: string | null,
): "RELEASING" | "FINISHED" | "CANCELLED" | "HIATUS" {
  if (!status) return "RELEASING";
  const upper = status.toUpperCase();
  if (["RELEASING", "FINISHED", "CANCELLED", "HIATUS"].includes(upper)) {
    return upper as "RELEASING" | "FINISHED" | "CANCELLED" | "HIATUS";
  }
  return "RELEASING";
}

export interface CharacterDetail {
  anilistId: number;
  name: string;
  nativeName: string | null;
  aliases: string[];
  imageUrl: string;
  role: string;
}

export interface MediaRelation {
  anilistId: number;
  title: string;
  coverImage: string;
  relationType: "PREQUEL" | "SEQUEL";
}

export interface MediaDetail extends SearchResult {
  characters: CharacterDetail[];
  relations: MediaRelation[];
}

/**
 * All the titles a series is known by, most-specific-first, for matching against
 * third-party sources.
 *
 * Fandom wikis are frequently named after the *romaji* title ("Akatsuki no Yona
 * Wiki", "Yagate Kimi ni Naru Wiki") while AniList's `synonyms` array often holds
 * only translations and abbreviations. Passing the romaji title alongside the
 * synonyms is what lets those wikis be recognised; omitting it is why titles like
 * "Yona of the Dawn" and "Bloom Into You" were unresolvable.
 */
export function mediaTitleForms(media: {
  title: string;
  romajiTitle?: string | null;
  englishTitle?: string | null;
  synonyms?: string[] | null;
}): string[] {
  const forms = [media.title, media.englishTitle, media.romajiTitle, ...(media.synonyms || [])];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const form of forms) {
    const trimmed = (form || "").trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

const SEARCH_QUERY = `
query ($search: String, $page: Int, $perPage: Int) {
  Page(page: $page, perPage: $perPage) {
    media(search: $search, sort: SEARCH_MATCH) {
      id
      title { romaji english native }
      coverImage { extraLarge large medium }
      chapters
      countryOfOrigin
      format
      status
      isAdult
      genres
      synonyms
    }
  }
}`;

const DISCOVERY_QUERY = `
query ($page: Int, $perPage: Int, $countryOfOrigin: CountryCode, $sort: [MediaSort], $status: MediaStatus) {
  Page(page: $page, perPage: $perPage) {
    pageInfo { lastPage total }
    media(type: MANGA, format_in: [MANGA, ONE_SHOT], sort: $sort, countryOfOrigin: $countryOfOrigin, status: $status) {
      id
      title { romaji english native }
      coverImage { extraLarge large medium }
      chapters
      countryOfOrigin
      format
      status
      isAdult
      genres
      synonyms
    }
  }
}`;

const DETAIL_QUERY = `
query ($id: Int) {
  Media(id: $id) {
    id
    title { romaji english native }
    coverImage { extraLarge large medium }
    bannerImage
    chapters
    countryOfOrigin
    format
    status
    isAdult
    genres
    synonyms
    relations {
      edges {
        relationType
        node {
          id
          title { romaji english }
          coverImage { large }
        }
      }
    }
    characters(sort: [ROLE, RELEVANCE], perPage: 40) {
      edges {
        role
        node {
          id
          name { full native alternative alternativeSpoiler }
          image { large medium }
        }
      }
    }
  }
}`;

function anilistBackoffMs(attempt: number): number {
  return Math.min(ANILIST_MAX_BACKOFF_MS, 2000 * 2 ** (attempt - 1));
}

async function gql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= ANILIST_MAX_ATTEMPTS; attempt++) {
    try {
      await reserveAniListSlot();
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 15000);
      let res: Response;
      try {
        res = await fetch(ANILIST_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ query, variables }),
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timeoutId);
      }
      if (!res.ok) {
        const retryAfterMs = parseRetryAfterMs(res.headers?.get("retry-after") ?? null);
        const waitMs = retryAfterMs ?? anilistBackoffMs(attempt);
        if ((res.status === 429 || res.status >= 500) && attempt < ANILIST_MAX_ATTEMPTS) {
          anilistCooldownUntil = Math.max(anilistCooldownUntil, Date.now() + waitMs);
          lastErr = new Error(`AniList API ${res.status}: ${await res.text()}`);
          continue;
        }
        throw new Error(`AniList API ${res.status}: ${await res.text()}`);
      }
      const json = await res.json();
      if (json.errors) throw new Error(`AniList: ${json.errors[0].message}`);
      return json.data;
    } catch (err) {
      lastErr = err;
      if (attempt < ANILIST_MAX_ATTEMPTS) {
        anilistCooldownUntil = Math.max(anilistCooldownUntil, Date.now() + anilistBackoffMs(attempt));
      }
    }
  }
  throw lastErr;
}

export async function searchMedia(search: string, limit = 10): Promise<SearchResult[]> {
  const data = await gql<{ Page: { media: AniListMedia[] } }>(SEARCH_QUERY, { search, page: 1, perPage: limit });
  return (data.Page?.media || []).map((m) => ({
    id: m.id,
    title: m.title.english ?? m.title.romaji,
    englishTitle: m.title.english,
    romajiTitle: m.title.romaji,
    nativeTitle: m.title.native,
    coverImage: m.coverImage.extraLarge || m.coverImage.large,
    chapters: m.chapters,
    countryOfOrigin: m.countryOfOrigin,
    format: m.format,
    status: normalizeMediaStatus(m.status),
    contentRating: determineContentRating(m.isAdult, m.genres),
    genres: m.genres || [],
    synonyms: m.synonyms || [],
  }));
}

export interface DiscoveryPage {
  results: SearchResult[];
  lastPage: number;
  total: number;
}

/**
 * Fetch one page of popular/trending manhwa/manga with pagination metadata.
 * Used by the catalog importer to walk the AniList discovery feed.
 */
export async function fetchPopularMediaPage({
  page = 1,
  perPage = 15,
  countryOfOrigin = "KR", // Korean webtoons/manhwa by default, or "JP" for manga
  sort = ["POPULARITY_DESC"],
  status,
}: {
  page?: number;
  perPage?: number;
  countryOfOrigin?: string;
  sort?: string[];
  status?: string;
} = {}): Promise<DiscoveryPage> {
  const cacheKey = `anilist:discovery-page:${page}:${perPage}:${countryOfOrigin}:${sort.join(",")}:${status || "ALL"}`;
  const cached = cacheGet<DiscoveryPage>(cacheKey);
  if (cached) return cached;

  const data = await gql<{
    Page: {
      pageInfo?: { lastPage?: number; total?: number };
      media: AniListMedia[];
    };
  }>(DISCOVERY_QUERY, {
    page,
    perPage,
    countryOfOrigin,
    sort,
    status: status || undefined,
  });

  const results = (data.Page?.media || []).map((m) => ({
    id: m.id,
    title: m.title.english ?? m.title.romaji,
    englishTitle: m.title.english,
    romajiTitle: m.title.romaji,
    nativeTitle: m.title.native,
    coverImage: m.coverImage.extraLarge || m.coverImage.large,
    chapters: m.chapters,
    countryOfOrigin: m.countryOfOrigin,
    format: m.format,
    status: normalizeMediaStatus(m.status),
    contentRating: determineContentRating(m.isAdult, m.genres),
    genres: m.genres || [],
    synonyms: m.synonyms || [],
  }));

  const result: DiscoveryPage = {
    results,
    lastPage: data.Page?.pageInfo?.lastPage || page,
    total: data.Page?.pageInfo?.total || results.length,
  };

  cacheSet(cacheKey, result, ANILIST_CACHE_TTL);
  return result;
}

/**
 * Dynamically fetch popular or trending manhwa/manga without any hardcoding.
 */
export async function fetchPopularMedia(options: {
  page?: number;
  perPage?: number;
  countryOfOrigin?: string;
  sort?: string[];
  status?: string;
} = {}): Promise<SearchResult[]> {
  const page = await fetchPopularMediaPage(options);
  return page.results;
}

export async function fetchMediaDetail(anilistId: number): Promise<MediaDetail> {
  const cacheKey = `anilist:detail:${anilistId}`;
  const cached = cacheGet<MediaDetail>(cacheKey);
  if (cached) return cached;

  const data = await gql<{ Media: AniListMedia }>(DETAIL_QUERY, { id: anilistId });
  const m = data.Media;
  const edges = m.characters?.edges || [];

  const result: MediaDetail = {
    id: m.id,
    title: m.title.english ?? m.title.romaji,
    englishTitle: m.title.english,
    romajiTitle: m.title.romaji,
    nativeTitle: m.title.native,
    coverImage: m.coverImage.extraLarge || m.coverImage.large,
    chapters: m.chapters,
    countryOfOrigin: m.countryOfOrigin,
    format: m.format,
    status: normalizeMediaStatus(m.status),
    contentRating: determineContentRating(m.isAdult, m.genres),
    genres: m.genres || [],
    synonyms: m.synonyms || [],
    relations: (m.relations?.edges || [])
      .filter((e) => e.relationType === "PREQUEL" || e.relationType === "SEQUEL")
      .map((e) => ({
        anilistId: e.node.id,
        title: e.node.title.english ?? e.node.title.romaji,
        coverImage: e.node.coverImage?.large || "",
        relationType: e.relationType as "PREQUEL" | "SEQUEL",
      })),
    characters: edges.map(toCharacterDetail),
  };

  cacheSet(cacheKey, result, ANILIST_CACHE_TTL);
  return result;
}


const CHARACTERS_PAGE_QUERY = `
query ($id: Int, $page: Int, $perPage: Int) {
  Media(id: $id) {
    title { romaji english native }
    synonyms
    characters(page: $page, perPage: $perPage, sort: [ROLE, RELEVANCE]) {
      pageInfo { currentPage lastPage hasNextPage }
      edges {
        role
        node {
          id
          name { full native alternative alternativeSpoiler }
          image { large medium }
        }
      }
    }
  }
}`;

export interface AniListCharactersPage {
  characters: CharacterDetail[];
  hasNextPage: boolean;
  lastPage: number;
  titleForms: string[];
}

/**
 * Fetch one page of a media's AniList character roster.
 * AniList caps this connection at 25 nodes per page, while `fetchMediaDetail`
 * only reads the first page. Backfills that need the whole cast paginate here.
 */
export async function fetchMediaCharactersPage(
  anilistId: number,
  page = 1,
  perPage = 25,
): Promise<AniListCharactersPage> {
  const cacheKey = `anilist:charpage:${anilistId}:${page}:${perPage}`;
  const cached = cacheGet<AniListCharactersPage>(cacheKey);
  if (cached) return cached;

  const data = await gql<{
    Media: {
      title: { romaji: string; english: string | null; native: string | null };
      synonyms?: string[] | null;
      characters?: {
        pageInfo?: { hasNextPage?: boolean; lastPage?: number };
        edges?: AniListCharacterEdge[];
      };
    };
  }>(CHARACTERS_PAGE_QUERY, { id: anilistId, page, perPage });

  const media = data.Media;
  const characters = (media.characters?.edges || []).map(toCharacterDetail);
  const result: AniListCharactersPage = {
    characters,
    hasNextPage: Boolean(media.characters?.pageInfo?.hasNextPage),
    lastPage: media.characters?.pageInfo?.lastPage || page,
    titleForms: mediaTitleForms({
      title: media.title.english ?? media.title.romaji,
      romajiTitle: media.title.romaji,
      englishTitle: media.title.english,
      synonyms: media.synonyms || [],
    }),
  };
  cacheSet(cacheKey, result, ANILIST_CACHE_TTL);
  return result;
}

export interface AllMediaCharacters {
  characters: CharacterDetail[];
  titleForms: string[];
  pagesFetched: number;
  truncated: boolean;
}

/**
 * Walk all AniList character pages for a media. Stops on the last page, an
 * empty page, or `maxPages` (guards against malformed pageInfo loops).
 */
export async function fetchAllMediaCharacters(
  anilistId: number,
  opts: { maxPages?: number } = {},
): Promise<AllMediaCharacters> {
  const maxPages = Math.max(1, opts.maxPages ?? 20);
  const byId = new Map<number, CharacterDetail>();
  const titleForms: string[] = [];
  let pagesFetched = 0;
  let truncated = false;

  for (let page = 1; page <= maxPages; page++) {
    const res = await fetchMediaCharactersPage(anilistId, page);
    pagesFetched++;
    if (page === 1) titleForms.push(...res.titleForms);
    for (const c of res.characters) {
      if (!byId.has(c.anilistId)) byId.set(c.anilistId, c);
    }
    if (!res.hasNextPage || res.characters.length === 0) break;
    if (page === maxPages) truncated = true;
  }

  return {
    characters: Array.from(byId.values()),
    titleForms,
    pagesFetched,
    truncated,
  };
}
