/**
 * Source provenance writes (plan Fase 1).
 *
 * One row per field a source adapter writes, so coverage audits can answer
 * "where did this description/debut come from" without guessing. Writes are
 * best-effort: provenance must never break the pipeline that produced the
 * data, and a stale Prisma client (pre-migration dev server) must degrade
 * to a no-op instead of crashing — same guard as ai-config.ts.
 */

import { prisma } from "./prisma";

export type ProvenanceSource =
  | "fandom"
  | "wikipedia"
  | "bangumi"
  | "kitsu"
  | "jikan"
  | "anilist"
  | "synthesis";

export type ProvenanceField =
  | "roster"
  | "image"
  | "description"
  | "status"
  | "faction"
  | "relationship"
  | "debut";

export type ProvenanceConfidence = "authoritative" | "corroborated" | "roster-only";

/** License label recorded per source. Jikan/Bangumi are unofficial/gray. */
export const SOURCE_LICENSES: Record<ProvenanceSource, string> = {
  fandom: "CC-BY-SA-3.0",
  wikipedia: "CC-BY-SA-4.0",
  bangumi: "gray",
  kitsu: "proprietary",
  jikan: "gray",
  anilist: "proprietary",
  synthesis: "proprietary",
};

/**
 * Chapter-capable sources may write debut/description bounds. Roster-only
 * sources never write chapter fields (hard rule, plan §2.1).
 */
export const SOURCE_CHAPTER_CAPABLE: Record<ProvenanceSource, boolean> = {
  fandom: true,
  wikipedia: true,
  bangumi: false,
  kitsu: false,
  jikan: false,
  anilist: false,
  synthesis: false,
};

export async function recordProvenance(
  characterId: string,
  source: ProvenanceSource,
  field: ProvenanceField,
  opts: { externalId?: string; url?: string; confidence?: ProvenanceConfidence } = {},
): Promise<void> {
  try {
    const confidence: ProvenanceConfidence =
      opts.confidence ??
      (SOURCE_CHAPTER_CAPABLE[source] &&
      (field === "debut" || field === "description" || field === "status" || field === "faction" || field === "relationship")
        ? "authoritative"
        : "roster-only");
    await prisma.characterSourceProvenance.create({
      data: {
        characterId,
        source,
        field,
        externalId: opts.externalId ?? null,
        url: opts.url ?? null,
        license: SOURCE_LICENSES[source],
        confidence,
      },
    });
  } catch {
    // Best-effort audit trail; never fail the write that produced the data.
  }
}
