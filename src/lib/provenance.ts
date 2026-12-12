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
  | "debut"
  | "lastAppearance";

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

const CHAPTER_FIELDS: ProvenanceField[] = [
  "debut",
  "lastAppearance",
  "description",
  "status",
  "faction",
  "relationship",
];

let staleClientWarned = false;

export async function recordProvenance(
  characterId: string,
  source: ProvenanceSource,
  field: ProvenanceField,
  opts: { externalId?: string; url?: string; confidence?: ProvenanceConfidence } = {},
): Promise<void> {
  try {
    const model = prisma.characterSourceProvenance;
    if (!model) {
      // Stale Prisma client (pre-migration dev server): warn once, loudly,
      // instead of silently dropping every provenance row forever.
      if (!staleClientWarned) {
        staleClientWarned = true;
        console.warn(
          "[provenance] CharacterSourceProvenance tidak ada di Prisma client — jalankan `npx prisma generate` lalu restart server. Pencatatan provenance dilewati.",
        );
      }
      return;
    }
    const confidence: ProvenanceConfidence =
      opts.confidence ??
      (SOURCE_CHAPTER_CAPABLE[source] && CHAPTER_FIELDS.includes(field) ? "authoritative" : "roster-only");
    // Unique (characterId, source, field): reruns refresh one row instead of
    // stacking duplicates, so audit row counts stay meaningful.
    await model.upsert({
      where: { characterId_source_field: { characterId, source, field } },
      create: {
        characterId,
        source,
        field,
        externalId: opts.externalId ?? null,
        url: opts.url ?? null,
        license: SOURCE_LICENSES[source],
        confidence,
      },
      update: {
        ...(opts.externalId !== undefined ? { externalId: opts.externalId } : {}),
        ...(opts.url !== undefined ? { url: opts.url } : {}),
        license: SOURCE_LICENSES[source],
        confidence,
        fetchedAt: new Date(),
      },
    });
  } catch (err) {
    // Best-effort audit trail; never fail the write that produced the data —
    // but a swallowed error here once hid a dead table for a whole run.
    console.warn(
      `[provenance] gagal mencatat ${source}/${field} untuk karakter ${characterId}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}
