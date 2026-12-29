import { resolveCharacterName } from "./name-resolution";

export interface ImageSourceCandidate {
  name: string;
  aliases?: string[];
  imageUrl: string;
}

export interface MissingImageCharacter {
  id: string;
  name: string;
  aliases: string[];
}

export interface ImageMatch {
  characterId: string;
  imageUrl: string;
  /** Index in the original candidate array (including entries without images). */
  candidateIndex: number;
}

/**
 * Match missing-image characters to image-bearing roster candidates using the
 * exact-tier resolver only. Fuzzy guesses are rejected so a portrait is never
 * copied onto a different character. Ambiguous forms (hitting different
 * candidates) are also rejected.
 */
export function matchCharacterImages(
  missing: MissingImageCharacter[],
  candidates: ImageSourceCandidate[],
): ImageMatch[] {
  const usable = candidates
    .map((candidate, index) => ({ candidate, index }))
    .filter(({ candidate }) => Boolean(candidate.imageUrl?.trim()));
  if (usable.length === 0 || missing.length === 0) return [];

  const pool = usable.map(({ candidate }, poolIndex) => ({
    id: String(poolIndex),
    name: candidate.name,
    aliases: candidate.aliases ?? [],
  }));

  const matches: ImageMatch[] = [];
  const matchedIds = new Set<string>();
  for (const character of missing) {
    if (matchedIds.has(character.id)) continue;
    const forms = [character.name, ...(character.aliases ?? [])]
      .map((form) => form.trim())
      .filter(Boolean);
    const hitPoolIndexes = new Set<number>();
    for (const form of forms) {
      const hit = resolveCharacterName(form, pool);
      if (hit !== null) hitPoolIndexes.add(Number(hit));
    }
    if (hitPoolIndexes.size !== 1) continue;

    const poolIndex = [...hitPoolIndexes][0];
    if (!Number.isInteger(poolIndex) || poolIndex < 0 || poolIndex >= usable.length) continue;
    const { candidate, index } = usable[poolIndex];
    const imageUrl = candidate.imageUrl.trim();
    if (!imageUrl) continue;
    matchedIds.add(character.id);
    matches.push({ characterId: character.id, imageUrl, candidateIndex: index });
  }
  return matches;
}
