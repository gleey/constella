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
  | "tenrai"
  | "jikan-edge"
  | "mal"
  | "shikimori"
  | "anilist"
  | "synthesis"
  | "legacy";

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

const KNOWN_SOURCES: ProvenanceSource[] = [
  "fandom", "wikipedia", "bangumi", "kitsu", "jikan", "tenrai", "jikan-edge", "mal", "shikimori", "anilist", "synthesis", "legacy",
];

/** Narrow an untrusted stored string (e.g. DraftIngestion.source) to a source. */
export function asProvenanceSource(value: string | null | undefined): ProvenanceSource | null {
  return value && (KNOWN_SOURCES as string[]).includes(value) ? (value as ProvenanceSource) : null;
}

/** License label recorded per source. Jikan/Tenrai/jikan-edge/Bangumi are unofficial/gray. */
export const SOURCE_LICENSES: Record<ProvenanceSource, string> = {
  fandom: "CC-BY-SA-3.0",
  wikipedia: "CC-BY-SA-4.0",
  bangumi: "gray",
  kitsu: "proprietary",
  jikan: "gray",
  tenrai: "gray",
  "jikan-edge": "gray",
  mal: "proprietary",
  shikimori: "gray",
  anilist: "proprietary",
  synthesis: "proprietary",
  legacy: "unknown",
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
  tenrai: false,
  "jikan-edge": false,
  mal: false,
  shikimori: false,
  anilist: false,
  synthesis: false,
  legacy: false,
};

const CHAPTER_FIELDS: ProvenanceField[] = [
  "debut",
  "lastAppearance",
  "description",
  "status",
  "faction",
  "relationship",
];

/** Chapter-position fields only a chapter-capable source may write (plan §G.2). */
const CHAPTER_POSITION_FIELDS: ProvenanceField[] = ["debut", "lastAppearance"];

interface ProvenanceWriter {
  upsert(args: {
    where: { characterId_source_field: { characterId: string; source: string; field: string } };
    create: Record<string, unknown>;
    update: Record<string, unknown>;
  }): Promise<unknown>;
}

let staleClientWarned = false;

const provRejectLogged = new Set<string>();

function writeProvenance(
  writer: ProvenanceWriter,
  characterId: string,
  source: ProvenanceSource,
  field: ProvenanceField,
  opts: { externalId?: string; url?: string; confidence?: ProvenanceConfidence },
): Promise<unknown> {
  // Guardrail: roster-only sources must never claim a chapter position.
  // Log once per source/field combo per process — 79 identical warnings per
  // batch (synthesis/debut, kitsu/debut) are noise, not actionable errors.
  if (!SOURCE_CHAPTER_CAPABLE[source] && CHAPTER_POSITION_FIELDS.includes(field)) {
    const key = `${source}/${field}`;
    if (!provRejectLogged.has(key)) {
      provRejectLogged.add(key);
      console.warn(
        `[provenance] DITOLAK ${source}/${field}: sumber bukan chapter-capable, tidak boleh menulis posisi chapter. (selanjutnya di-skip tanpa log)`,
      );
    }
    return Promise.resolve(null);
  }
  const confidence: ProvenanceConfidence =
    opts.confidence ??
    (SOURCE_CHAPTER_CAPABLE[source] && CHAPTER_FIELDS.includes(field) ? "authoritative" : "roster-only");
  // Unique (characterId, source, field): reruns refresh one row instead of
  // stacking duplicates, so audit row counts stay meaningful.
  return writer.upsert({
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
}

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
    await writeProvenance(model as unknown as ProvenanceWriter, characterId, source, field, opts);
  } catch (err) {
    // Best-effort audit trail; never fail the write that produced the data —
    // but a swallowed error here once hid a dead table for a whole run.
    console.warn(
      `[provenance] gagal mencatat ${source}/${field} untuk karakter ${characterId}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

/**
 * Transactional variant: writes inside the caller's tx so provenance commits
 * atomically with the data (approve route). Structural writer type keeps this
 * usable with any Prisma transaction client without importing generated types.
 * Errors propagate — the caller decides whether the tx should roll back.
 */
export async function recordProvenanceTx(
  tx: { characterSourceProvenance?: unknown },
  characterId: string,
  source: ProvenanceSource,
  field: ProvenanceField,
  opts: { externalId?: string; url?: string; confidence?: ProvenanceConfidence } = {},
): Promise<void> {
  const model = tx.characterSourceProvenance as ProvenanceWriter | undefined;
  if (!model) {
    throw new Error("CharacterSourceProvenance tidak ada di Prisma client (stale generate?)");
  }
  await writeProvenance(model, characterId, source, field, opts);
}
