/**
 * AI-assisted auto-resolution for unresolved names inside a draft's parsedJson.
 *
 * Used by POST /api/admin/drafts/bulk-review when `resolveUnresolved=true`
 * ("full control to AI" mode): instead of blocking approval on unresolved
 * names, we deterministically retry a stricter name match and otherwise
 * discard the relationship/faction entries that reference them. The source
 * character itself still gets its descriptions, statuses, and resolvable
 * relationships approved — nothing silently blocks the queue anymore.
 */

import { resolveCharacterName, resolveFactionName } from "@/lib/name-resolution";
import type { GeminiParsedCharacter } from "@/lib/gemini";

export interface AutoResolveResult {
  parsedJson: GeminiParsedCharacter;
  unresolvedNames: string[];
  actions: Array<{ name: string; action: "mapped" | "discarded" }>;
}

export function autoResolveDraft(params: {
  parsedJson: unknown;
  unresolvedNames: string[];
  characters: Array<{ id: string; name: string; aliases: string[] }>;
  factions: Array<{ id: string; name: string }>;
}): AutoResolveResult {
  const parsed = (params.parsedJson ?? {}) as GeminiParsedCharacter;
  const unresolved = new Set(params.unresolvedNames);
  const actions: AutoResolveResult["actions"] = [];

  const relationships = (parsed.relationships ?? []).filter((r) => {
    if (!r?.targetName) return false;
    if (!unresolved.has(r.targetName)) return true;
    const mapped = resolveCharacterName(r.targetName, params.characters);
    actions.push({ name: r.targetName, action: mapped ? "mapped" : "discarded" });
    return Boolean(mapped);
  });

  const factions = (parsed.factions ?? []).filter((f) => {
    if (!f?.factionName) return false;
    if (!unresolved.has(f.factionName)) return true;
    const mapped = resolveFactionName(f.factionName, params.factions);
    actions.push({ name: f.factionName, action: mapped ? "mapped" : "discarded" });
    return Boolean(mapped);
  });

  // Unresolved names that never appeared in relationships/factions (rare, but
  // possible if the JSON was edited by hand) are dropped from the list so the
  // approve guard no longer blocks the draft.
  for (const name of unresolved) {
    if (!actions.some((a) => a.name === name)) {
      actions.push({ name, action: "discarded" });
    }
  }

  return {
    parsedJson: {
      introducedAtChapter: parsed.introducedAtChapter ?? 1,
      descriptions: parsed.descriptions ?? [],
      statuses: parsed.statuses ?? [],
      relationships,
      factions,
    },
    unresolvedNames: [],
    actions,
  };
}
