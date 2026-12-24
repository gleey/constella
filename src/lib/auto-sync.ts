/**
 * Dynamic Media & Character Catalog Synchronization.
 * Fetches real media and characters purely from AniList API and Fandom Wiki API.
 * No hardcoded manga lists or fabricated character image URLs.
 */

import { prisma } from "./prisma";
import { fetchPopularMedia, fetchMediaDetail, mediaTitleForms, type CharacterDetail } from "./anilist";
import { resolveFandomWikiSubdomain, fetchCharacterImage, fetchFandomCategoryCharacters, FandomTransientError } from "./fandom";
import { resolveCharacterName } from "./name-resolution";
import { fetchAltCharacterRoster } from "./alt-sources";
import { normalizeName, shouldMergeCharacters, canonicalizeName } from "./name-dedupe";
import { resolveTotalChapters } from "./chapter-count";

export interface SyncResultItem {
  id: string;
  title: string;
  anilistId: number;
  coverImage: string;
  charactersSynced: number;
}

/**
 * Helper to identify broken or fake character image URLs (e.g. old hallucinated CDN hashes or local placeholders)
 */
export function isBrokenImageUrl(url?: string | null): boolean {
  if (!url || !url.trim()) return true;
  if (url.startsWith("/images/")) return true;
  const lower = url.toLowerCase();
  if (
    lower.includes("default.jpg") ||
    lower.includes("_default.") ||
    lower.includes("placeholder") ||
    lower.includes("no_image") ||
    lower.includes("no-image")
  ) {
    return true;
  }
  // Detected hallucinated hashes from previous mock catalogs
  if (/b(?:1784|2049|2201|2158|2259|2301|2210|13959|33109|3311)\d*-[a-zA-Z0-9]+/.test(url)) {
    return true;
  }
  return false;
}

/**
 * Dynamically synchronizes popular Manhwa & Manga from AniList API and enriches
 * character data & images from AniList and Fandom Wiki.
 */
export async function syncPopularMedia(limit = 12): Promise<{ count: number; media: SyncResultItem[] }> {
  console.log(`[AutoSync] Fetching top ${limit} trending/popular manhwa from AniList API...`);

  const popular = await fetchPopularMedia({
    page: 1,
    perPage: limit,
    countryOfOrigin: "KR",
    sort: ["POPULARITY_DESC"],
  });

  const results: SyncResultItem[] = [];

  for (const item of popular) {
    try {
      console.log(`[AutoSync] Processing "${item.title}" (AniList ID: ${item.id})...`);
      const detail = await fetchMediaDetail(item.id);

      const previousMedia = await prisma.media.findUnique({
        where: { anilistId: detail.id },
        select: { totalChapters: true },
      });
      const { totalChapters: resolvedChapters } = await resolveTotalChapters(
        detail,
        previousMedia?.totalChapters,
      );
      const resolvedStatus = detail.status;

      // 1. Upsert Media with verified live cover, chapter counts, and release status
      const media = await prisma.media.upsert({
        where: { anilistId: detail.id },
        create: {
          anilistId: detail.id,
          title: detail.title,
          type: detail.countryOfOrigin === "KR" ? "MANHWA" : "MANGA",
          coverImage: detail.coverImage,
          totalChapters: resolvedChapters,
          chapterNumberingSource: "official_en",
          countryOfOrigin: detail.countryOfOrigin || "KR",
          status: resolvedStatus,
          contentRating: detail.contentRating,
          genres: detail.genres,
        },
        update: {
          title: detail.title,
          coverImage: detail.coverImage,
          totalChapters: resolvedChapters,
          status: resolvedStatus,
          contentRating: detail.contentRating,
          genres: detail.genres,
        },
      });

      // 2. Dynamically resolve Fandom Wiki for this series
      const wikiSubdomain = await resolveFandomWikiSubdomain(
        detail.title,
        mediaTitleForms(detail),
      );
      if (wikiSubdomain) {
        console.log(`[AutoSync] Resolved Fandom wiki for "${detail.title}": ${wikiSubdomain}`);
      }

      // 3. Compile characters from AniList API, fallback to Fandom Category:Characters if AniList cast is empty
      let characterCandidates: Array<{
        name: string;
        aliases: string[];
        imageUrl: string;
        introducedAtChapter: number;
        role?: string;
      }> = [];

      if (detail.characters && detail.characters.length > 0) {
        characterCandidates = detail.characters.map((c: CharacterDetail, idx: number) => ({
          name: normalizeName(c.name),
          aliases: [...(c.aliases || [])],
          imageUrl: c.imageUrl,
          introducedAtChapter: idx === 0 ? 1 : Math.min(10, detail.chapters || 1),
          role: c.role,
        }));
      }

      // Merge in additional cast members from Fandom Wiki if available
      if (wikiSubdomain) {
        try {
          const fandomChars = await fetchFandomCategoryCharacters(wikiSubdomain, 30);
          for (const fc of fandomChars) {
            const matchIndex = characterCandidates.findIndex((c) =>
              shouldMergeCharacters(c.name, fc.name) !== null ||
              canonicalizeName(c.name) === canonicalizeName(fc.name)
            );
            if (matchIndex >= 0) {
              const matched = characterCandidates[matchIndex];
              if (isBrokenImageUrl(matched.imageUrl) && fc.imageUrl) {
                matched.imageUrl = fc.imageUrl;
              }
              if (!matched.aliases.includes(fc.name)) {
                matched.aliases.push(fc.name);
              }
            } else {
              characterCandidates.push({
                name: normalizeName(fc.name),
                aliases: [],
                imageUrl: fc.imageUrl,
                introducedAtChapter: characterCandidates.length === 0 ? 1 : Math.min(15, detail.chapters || 1),
                role: characterCandidates.length === 0 ? "MAIN" : "SUPPORTING",
              });
            }
          }
        } catch (e: unknown) {
          const msg = e instanceof Error ? e.message : String(e);
          console.warn(`[AutoSync] Could not fetch fandom characters for ${detail.title}: ${msg}`);
          // A 429/5xx/network failure means the roster is incomplete; abort
          // this media so the outer catch records it instead of persisting a
          // partial cast.
          if (e instanceof FandomTransientError) throw e;
        }
      }
      characterCandidates = characterCandidates.filter((c) => c.name.length > 0);

      // Fallback: no AniList cast and no Fandom cast → Wikipedia / Kitsu roster.
      if (characterCandidates.length === 0) {
        try {
          const altRoster = await fetchAltCharacterRoster(
            detail.title,
            detail.synonyms || [],
            detail.countryOfOrigin === "KR" ? "MANHWA" : "MANGA",
            40,
            // Bangumi per-media opt-in (plan 3.1): candidates empty here.
            { sources: ["bangumi"] },
          );
          for (const rc of altRoster) {
            characterCandidates.push({
              name: normalizeName(rc.name),
              aliases: rc.aliases,
              imageUrl: rc.imageUrl,
              introducedAtChapter: characterCandidates.length === 0 ? 1 : Math.min(15, detail.chapters || 1),
              role: characterCandidates.length === 0 ? "MAIN" : "SUPPORTING",
            });
          }
          if (altRoster.length > 0) {
            console.log(`[AutoSync] Fallback sources supplied ${altRoster.length} characters for "${detail.title}".`);
          }
        } catch (e) {
          console.warn(`[AutoSync] Fallback roster failed for ${detail.title}: ${(e as Error).message}`);
        }
        characterCandidates = characterCandidates.filter((c) => c.name.length > 0);
      }

      let syncedCharCount = 0;
      let protagonistAssigned = false;

      const existingCharacters = await prisma.character.findMany({
        where: { mediaId: media.id },
      });

      // 4. Resolve live portraits in parallel BEFORE the DB upsert loop so the
      // per-character network calls overlap instead of serializing per create.
      const resolvedImages: (string | null)[] = new Array(characterCandidates.length).fill(null);
      if (wikiSubdomain) {
        const IMG_CONCURRENCY = 6;
        for (let i = 0; i < characterCandidates.length; i += IMG_CONCURRENCY) {
          const batch = characterCandidates.slice(i, i + IMG_CONCURRENCY);
          const results = await Promise.allSettled(
            batch.map((cand) =>
              isBrokenImageUrl(cand.imageUrl)
                ? fetchCharacterImage(wikiSubdomain, cand.name, cand.aliases)
                : Promise.resolve(null)
            )
          );
          results.forEach((r, j) => {
            if (r.status === "fulfilled" && r.value) resolvedImages[i + j] = r.value;
          });
        }
      }

      for (let idx = 0; idx < characterCandidates.length; idx++) {
        const cand = characterCandidates[idx];
        let finalImage = cand.imageUrl;

        // If character image is missing or broken, use the live Fandom image
        if (isBrokenImageUrl(finalImage) && wikiSubdomain && resolvedImages[idx]) {
          finalImage = resolvedImages[idx]!;
        }

        const matchedId = resolveCharacterName(cand.name, existingCharacters);
        const existing = matchedId ? existingCharacters.find((c) => c.id === matchedId) : null;

        if (existing) {
          // If existing image is broken or empty, update it with live image
          if (finalImage && isBrokenImageUrl(existing.imageUrl)) {
            await prisma.character.update({
              where: { id: existing.id },
              data: {
                imageUrl: finalImage,
                aliases: Array.from(new Set([...existing.aliases, ...cand.aliases])),
              },
            });
            existing.imageUrl = finalImage;
          }
        } else {
          // AniList's first MAIN-role cast member is the series protagonist.
          const isProtagonist = cand.role === "MAIN" && !protagonistAssigned;
          if (isProtagonist) protagonistAssigned = true;

          const newChar = await prisma.character.create({
            data: {
              mediaId: media.id,
              name: normalizeName(cand.name),
              aliases: cand.aliases,
              imageUrl: finalImage || "",
              introducedAtChapter: cand.introducedAtChapter,
              isProtagonist,
            },
          });

          // Add initial default status and description
          await prisma.characterStatus.create({
            data: {
              characterId: newChar.id,
              status: "Alive",
              validFrom: cand.introducedAtChapter,
              validUntil: null,
              isSensitive: false,
            },
          });

          await prisma.characterDescription.create({
            data: {
              characterId: newChar.id,
              text: `${cand.name} is a character featured in ${detail.title}.`,
              validFrom: cand.introducedAtChapter,
              validUntil: null,
              isSensitive: false,
            },
          });
        }

        syncedCharCount++;
      }

      results.push({
        id: media.id,
        title: media.title,
        anilistId: media.anilistId,
        coverImage: media.coverImage,
        charactersSynced: syncedCharCount,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`[AutoSync] Error syncing media "${item.title}":`, msg);
    }
  }

  return { count: results.length, media: results };
}
