import {
  canonicalNameKey,
  duplicateKey,
  duplicateKeyTokens,
} from "./name-resolution";

export const cleanDuplicateName = (name: string) =>
  name.trim()
    .replace(/^<big>(.*?)<\/big>$/i, "$1")
    .trim();

const normName = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");

export function shouldMergeDuplicateGroup(title: string, names: string[]) {
  if (title === "Wind Breaker" || title === "Requiem of the Rose King") return false;
  const cleanNames = names.map(cleanDuplicateName);
  if (title === "Attack on Titan: No Regrets" && duplicateKey(cleanNames[0]) === "attack avengers on titan") return false;
  const tokens = duplicateKeyTokens(cleanNames[0]);
  const identicalNames = new Set(cleanNames.map(normName)).size === 1;
  return tokens.length >= 2 || identicalNames || canonicalNameKey(cleanNames[0]) === "baeksanryu";
}

export function isEmptyWrongWikiHusk(
  character: {
    name: string;
    aliases: string[];
    imageUrl: string;
    _count: Record<string, number>;
  },
  imageHost: string,
  emptyForeignNames: Set<string>,
) {
  if (character.aliases.length > 0) return false;
  if (Object.values(character._count).some((count) => count > 0)) return false;
  const foreignPortrait = character.imageUrl.toLowerCase().includes(
    `static.wikia.nocookie.net/${imageHost}/`,
  );
  const foreignEmpty = !character.imageUrl && emptyForeignNames.has(character.name.toLowerCase());
  return foreignPortrait || foreignEmpty;
}
