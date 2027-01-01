/**
 * Gemini API structured parsing.
 * PRD 4.C step 3: parse raw wikitext → structured character data JSON.
 *
 * Uses @google/genai SDK.
 */

import http from "node:http";
import https from "node:https";
import { GoogleGenAI, Type } from "@google/genai";
import { getAiProviders, getExtractionSettings, type ExtractionSettings } from "@/lib/ai-config";

// ponytail: env-based model getters (getGeminiModels etc.) deleted — all LLM
// paths now go through getAiProviders() (DB /admin/settings, env fallback
// inside ai-config). Dead sync getters invited env-bypass regressions.

/**
 * POST JSON via node:http(s) pinned to IPv4, returning a fetch-style Response.
 * Node's global fetch (undici) fails with a bare ETIMEDOUT against some
 * providers (observed: inference.freepi.ai): its resolver picks the host's
 * NAT64 IPv6 (64:ff9b::/96), unreachable from this network, and never falls
 * back — while the A record works (curl and raw https.request family:4 both
 * succeed). Same workaround as live-chapters.requestIPv4Now. Upgrade path:
 * an undici Agent({ connect: { family: 4 } }) dispatcher if the `undici`
 * package is ever added as a dependency.
 */
const NATIVE_FETCH = globalThis.fetch;

function postJsonIPv4(
  url: string,
  headers: Record<string, string>,
  body: string,
  timeoutMs: number,
): Promise<Response> {
  // Tests stub globalThis.fetch; honor the stub instead of silently making a
  // real network call (provider-chain/gemini-normalize tests stubbed fetch
  // before this helper existed and would otherwise hit real providers).
  if (globalThis.fetch !== NATIVE_FETCH) {
    return globalThis.fetch(url, {
      method: "POST",
      headers,
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });
  }
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const lib = u.protocol === "http:" ? http : https;
    const req = lib.request(
      {
        protocol: u.protocol,
        hostname: u.hostname,
        port: u.port || (u.protocol === "http:" ? 80 : 443),
        path: u.pathname + u.search,
        method: "POST",
        family: 4,
        headers: { ...headers, "Content-Length": Buffer.byteLength(body) },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk) => chunks.push(chunk as Buffer));
        res.on("end", () => {
          clearTimeout(timer);
          resolve(
            new Response(Buffer.concat(chunks).toString("utf8"), {
              status: res.statusCode ?? 0,
            }),
          );
        });
      },
    );
    const timer = setTimeout(
      () => req.destroy(new Error(`POST ${u.hostname} timed out after ${timeoutMs}ms`)),
      timeoutMs,
    );
    req.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    req.end(body);
  });
}


export interface GeminiParsedCharacter {
  introducedAtChapter: number;
  /** P1.10: every returned description was rejected as meta/no-info. */
  noInfo?: boolean;
  descriptions: {
    text: string;
    validFrom: number;
    validUntil: number | null;
    isSensitive: boolean;
  }[];
  statuses: {
    status: string;
    validFrom: number;
    validUntil: number | null;
    isSensitive: boolean;
  }[];
  relationships: {
    targetName: string;
    relationType: string;
    validFrom: number;
    validUntil: number | null;
    isSensitive: boolean;
  }[];
  factions: {
    factionName: string;
    validFrom: number;
    validUntil: number | null;
    isSensitive: boolean;
  }[];
}

const SYSTEM_INSTRUCTION = `You are an expert anime/manga/manhwa lore archivist and data extraction assistant for a temporal character relationship database.

Your task: parse raw Fandom wikitext about a character and produce ACCURATE, RICH, HIGHLY GRANULAR STRUCTURED JSON with chapter-based temporal progression.

CRITICAL RULES:
1. ALL CHAPTER NUMBERS MUST USE THE NUMBERING SYSTEM SPECIFIED BY THE USER.
2. "validUntil" is EXCLUSIVE — it means "valid UP TO BUT NOT INCLUDING this chapter":
   - If a character state/description is active from chapter 1 through chapter 25, write: validFrom: 1, validUntil: 26.
   - If a state/description is ongoing through the rest of the series, write: validUntil: null.
   - NEVER write validUntil <= validFrom. If unknown end, use null.
3. "introducedAtChapter": The very first chapter where this character debuts or is introduced. Must be >= 1.
4. "descriptions" — DYNAMIC STORY PROGRESSION (VERY IMPORTANT):
   - You MUST generate MULTIPLE (3 to 8) chronological description phases that capture the character's evolution across major story arcs or chapter milestones!
   - DO NOT provide just one single description for the entire series.
   - Example progression for a protagonist:
     * Phase 1 (Ch 1 - 25): Initial status, weakness, origin, or early struggles.
     * Phase 2 (Ch 25 - 60): First awakening, gaining power, joining first guild or dungeon raid.
     * Phase 3 (Ch 60 - 110): Mid-story evolution, new rank, major accomplishments.
     * Phase 4 (Ch 110 - 160): Climax or international recognition, true form or higher ascension.
     * Phase 5 (Ch 160 - null): Final endgame powers, ruler/monarch, ultimate destiny.
   - Each phase description should be 1 to 3 informative, spoiler-aware sentences.
5. "relationships" — SPECIFIC RELATION TYPES (VERY IMPORTANT):
   - Every relationship MUST use a specific, meaningful, lore-accurate relationship type.
   - ACCEPTABLE TYPES: "Enemy", "Rival", "Partner", "Love Interest", "Husband / Wife", "Friend", "Father / Son", "Mother / Son", "Brother / Sister", "Master / Disciple", "Subordinate", "Superior", "Sworn Brother", "Contractor", "Guild Member", "Allies", "Unknown".
   - STRICT PROHIBITION: NEVER use generic labels like "Connected", "Related", "Known", or "Associate".
   - SPOILER-SAFE REVEALS: when a relationship exists but its true nature, family link, or secret identity is only revealed later, write TWO phases. Use relationType "Unknown" from the first chapter where a link is apparent until the reveal chapter (validUntil = reveal chapter), then the real relationType with validFrom = reveal chapter. NEVER expose the revealed type before that chapter.
   - Extract EVERY relationship the character canonically has with another named character from this wikitext — including minor or brief ones. Under-extraction is worse than a slightly imperfect chapter bound.
   - When an exact chapter is unknown, estimate from story arcs and pacing. An approximate validFrom is acceptable and far better than omitting a real relationship.
   - Capture temporal changes in relationships (e.g. "Stranger" -> "Rival" -> "Ally" -> "Love Interest").
6. "statuses":
   - Allowed values: "Alive", "Deceased", "Imprisoned", "MIA", "Unknown".
   - If character dies mid-story at Chapter 110, create:
     * status: "Alive", validFrom: introducedAtChapter, validUntil: 110
     * status: "Deceased", validFrom: 110, validUntil: null
7. "isSensitive" guidelines:
   - true: Plot twists, deaths, betrayals, secret family relations, secret identities, major endgame power-ups.
   - false: Publicly known facts from their debut, initial rank, starting guild, general status.
8. OUTPUT FORMAT: Return ONLY valid JSON matching the provided schema.
9. GROUNDING: Only extract names, events, and chapter bounds stated or clearly implied in the source text. NEVER invent a relationship, faction, death, or story milestone that is not in the text. If the source is thin, fewer phases are correct — do not pad to reach a phase count.
10. NEVER narrate the source itself ("the supplied wikitext…", "this source…") and NEVER summarize a volume, chapter, or arc instead of the character. If the text is only an infobox, empty page, volume synopsis, or has no character-specific information, return an empty "descriptions" array (and no invented status/relationship/faction rows).`;

/**
 * Gemini native responseJsonSchema for GeminiParsedCharacter.
 * Guarantees valid JSON output matching the interface without markdown fence stripping.
 */
const GEMINI_CHARACTER_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    introducedAtChapter: {
      type: Type.INTEGER,
      description: "First chapter where this character appears. Must be >= 1.",
    },
    descriptions: {
      type: Type.ARRAY,
      description: "3-8 chronological description phases capturing the character's story arc evolution.",
      items: {
        type: Type.OBJECT,
        properties: {
          text: { type: Type.STRING, description: "1-3 sentence description of this story phase." },
          validFrom: { type: Type.INTEGER, description: "Chapter number where this phase starts." },
          validUntil: { type: Type.INTEGER, description: "Exclusive upper bound chapter. Omit or set 0 for ongoing." },
          isSensitive: { type: Type.BOOLEAN, description: "True if this reveals plot twists, deaths, or major spoilers." },
        },
        required: ["text", "validFrom", "isSensitive"],
        propertyOrdering: ["text", "validFrom", "validUntil", "isSensitive"],
      },
    },
    statuses: {
      type: Type.ARRAY,
      description: "Character life statuses across chapters.",
      items: {
        type: Type.OBJECT,
        properties: {
          status: { type: Type.STRING, description: "One of: Alive, Deceased, Imprisoned, MIA, Unknown." },
          validFrom: { type: Type.INTEGER },
          validUntil: { type: Type.INTEGER, description: "Exclusive upper bound. Omit or set 0 for ongoing." },
          isSensitive: { type: Type.BOOLEAN },
        },
        required: ["status", "validFrom", "isSensitive"],
        propertyOrdering: ["status", "validFrom", "validUntil", "isSensitive"],
      },
    },
    relationships: {
      type: Type.ARRAY,
      description: "Lore-accurate relationships with other characters, with temporal bounds.",
      items: {
        type: Type.OBJECT,
        properties: {
          targetName: { type: Type.STRING, description: "Full name of the related character." },
          relationType: { type: Type.STRING, description: "Specific relationship type (Enemy, Rival, Partner, Friend, etc.)." },
          validFrom: { type: Type.INTEGER },
          validUntil: { type: Type.INTEGER, description: "Exclusive upper bound. Omit or set 0 for ongoing." },
          isSensitive: { type: Type.BOOLEAN },
        },
        required: ["targetName", "relationType", "validFrom", "isSensitive"],
        propertyOrdering: ["targetName", "relationType", "validFrom", "validUntil", "isSensitive"],
      },
    },
    factions: {
      type: Type.ARRAY,
      description: "Guilds, organizations, or factions the character belongs to.",
      items: {
        type: Type.OBJECT,
        properties: {
          factionName: { type: Type.STRING, description: "Name of the faction or guild." },
          validFrom: { type: Type.INTEGER },
          validUntil: { type: Type.INTEGER, description: "Exclusive upper bound. Omit or set 0 for ongoing." },
          isSensitive: { type: Type.BOOLEAN },
        },
        required: ["factionName", "validFrom", "isSensitive"],
        propertyOrdering: ["factionName", "validFrom", "validUntil", "isSensitive"],
      },
    },
  },
  required: ["introducedAtChapter", "descriptions", "statuses", "relationships", "factions"],
  propertyOrdering: ["introducedAtChapter", "descriptions", "statuses", "relationships", "factions"],
} as const;

// Text form of the schema above for OpenAI-compatible providers. Unlike the
// Gemini path (responseJsonSchema), json_object mode gives those models no
// structural constraint, so without this many drift to invented key names
// ("characterName", "name", nested "phases") that normalization then drops.
const OUTPUT_SCHEMA_CONTRACT = `
10. OUTPUT SCHEMA — return exactly this shape with these exact key names (no other keys, no markdown fences):
{
  "introducedAtChapter": <number >= 1>,
  "descriptions": [{ "text": "<string>", "validFrom": <number>, "validUntil": <number|null>, "isSensitive": <boolean> }],
  "statuses": [{ "status": "Alive|Deceased|Imprisoned|MIA|Unknown", "validFrom": <number>, "validUntil": <number|null>, "isSensitive": <boolean> }],
  "relationships": [{ "targetName": "<string>", "relationType": "<string>", "validFrom": <number>, "validUntil": <number|null>, "isSensitive": <boolean> }],
  "factions": [{ "factionName": "<string>", "validFrom": <number>, "validUntil": <number|null>, "isSensitive": <boolean> }]
}
Use "targetName" for the related character and "factionName" for the faction — never "characterName" or "name" as those keys. Do NOT nest arrays under a "phases" key; put descriptions, statuses, relationships, and factions in the five top-level keys above. Always include all five top-level keys, even when an array is empty.`;

function asRecord(val: unknown): Record<string, unknown> {
  return val && typeof val === "object" && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : {};
}

function errMsg(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  // Surface the root cause code (e.g. ETIMEDOUT) — fetch hides it behind a
  // bare "fetch failed" message, which made Freepi outages undiagnosable.
  const cause = (err as { cause?: unknown }).cause;
  const code =
    cause && typeof cause === "object"
      ? (cause as { code?: unknown }).code
      : undefined;
  return typeof code === "string" && code ? `${err.message} (${code})` : err.message;
}

function parseChapterInt(val: unknown, fallback: number): number {
  if (typeof val === "number" && Number.isInteger(val)) return Math.max(1, val);
  if (typeof val === "string") {
    const m = val.match(/\d+/);
    if (m) return Math.max(1, parseInt(m[0], 10));
  }
  return fallback;
}

function parseChapterIntOrNull(val: unknown): number | null {
  if (typeof val === "number" && Number.isInteger(val) && val > 0) return val;
  if (typeof val === "string") {
    const m = val.match(/\d+/);
    if (m) {
      const n = parseInt(m[0], 10);
      return n > 0 ? n : null;
    }
  }
  return null;
}

/** P1/N5/N9/N11: source narration, volume synopses, and admissions of missing
 *  character information are not character lore. Keep regexes narrow enough
 *  that "introduced in Volume 1" and ordinary biography prose survive. */
export const META_TEXT_DESC_PATTERN = /supplied wikitext|wikitext is|arc infobox|this infobox|the passage describes|the provided text|based on the wikitext|the provided source|supplied source text is|in this source|not detailed in this source/i;
export const VOLUME_SYNOPSIS_DESC_PATTERN = /volume of the manga adaptation|collects chapters|novel chapters|manga volume page|pages, published/i;
export const NO_INFO_DESC_PATTERN = /does not contain|contains no|no verifiable information|does not provide[^.]*details|available source material|only of an infobox|only of a generic|only of an empty/i;
export const JUNK_DESC_PATTERN = new RegExp(
  [META_TEXT_DESC_PATTERN, VOLUME_SYNOPSIS_DESC_PATTERN, NO_INFO_DESC_PATTERN].map((r) => r.source).join("|"),
  "i",
);
export const LIGHT_META_SENTENCE_PATTERN = /(^|[.!?])\s*[^.!?]*\b(?:in this source|in this text|this passage)\b[^.!?]*[.!?]\s*$/i;
export function cleanDescriptionText(text: string): string {
  return text.replace(LIGHT_META_SENTENCE_PATTERN, "$1").trim();
}

/**
 * Normalizes any schema variations returned by LLM into strict GeminiParsedCharacter format.
 */
export function normalizeGeminiOutput(rawInput: unknown, totalChapters: number, characterName = ""): GeminiParsedCharacter {
  const raw = asRecord(rawInput);
  const introducedAtChapter = parseChapterInt(raw.introducedAtChapter, 1);

  // Some models nest everything under a top-level "phases" array (one entry
  // per story phase carrying its own descriptions/statuses/relationships/
  // factions, or the phase record itself being the description/status).
  // Flatten into the canonical arrays, inheriting phase bounds when a child
  // omits its own — otherwise those relations/descriptions silently vanish.
  const rawPhases = (Array.isArray(raw.phases) ? raw.phases : []).map(asRecord);
  const inheritBounds = (child: unknown, parent: Record<string, unknown>) => {
    const c = asRecord(child);
    return { ...c, validFrom: c.validFrom ?? parent.validFrom, validUntil: c.validUntil ?? parent.validUntil };
  };
  const phaseChildren = (key: string): unknown[] =>
    rawPhases.flatMap((phase) =>
      Array.isArray(phase[key]) ? phase[key].map((c) => inheritBounds(c, phase)) : [],
    );
  const phaseDescriptions = rawPhases.flatMap((phase) => {
    const out: unknown[] = Array.isArray(phase.descriptions)
      ? phase.descriptions.map((c) => inheritBounds(c, phase))
      : [];
    if (String(phase.text || phase.description || phase.content || "").trim()) out.push(phase);
    return out;
  });
  const phaseStatuses = rawPhases.flatMap((phase) => {
    const out: unknown[] = Array.isArray(phase.statuses)
      ? phase.statuses.map((c) => inheritBounds(c, phase))
      : [];
    if (phase.status) out.push(phase);
    return out;
  });

  const rawDescriptions = [
    ...(Array.isArray(raw.descriptions) ? raw.descriptions : []),
    ...phaseDescriptions,
  ];
  const descriptions = rawDescriptions
    .map((item: unknown) => {
      const d = asRecord(item);
      const text = cleanDescriptionText(String(d.text || d.description || d.content || "").trim());
    const validFrom = parseChapterInt(d.validFrom, introducedAtChapter);
    let validUntil = parseChapterIntOrNull(d.validUntil);
    if (validUntil !== null && validUntil <= validFrom) {
      validUntil = validFrom + 20;
    }
    if (totalChapters > 0 && validUntil !== null && validUntil > totalChapters) {
      validUntil = null;
    }
    return {
      text,
      validFrom,
      validUntil,
      isSensitive: typeof d.isSensitive === "boolean" ? d.isSensitive : validFrom > introducedAtChapter + 20,
    };
    })
    // Items without text are dropped, never fabricated ("Character arc N"
    // and the old "Debuted in the series." stub polluted 87 rows).
    .filter((d) => d.text.length > 0 && !JUNK_DESC_PATTERN.test(d.text));
  const rejectedMeta = rawDescriptions.length - descriptions.length;
  if (rejectedMeta > 0) {
    console.warn(`[NORMALIZE] meta-text dibuang: ${characterName || "(unknown)"} (${rejectedMeta} fase)`);
  }

  // No description fabrication: an extraction with no usable text stays
  // description-less (consumers guard length > 0) and --resume retries it.

  const rawStatuses = [
    ...(Array.isArray(raw.statuses) ? raw.statuses : []),
    ...phaseStatuses,
  ];
  // Master plan D10/1.2: degenerate intervals (validUntil <= validFrom) are
  // DISCARDED for statuses/relations/factions, never stretched to open-ended.
  // Descriptions keep the validFrom + 20 repair above: their text is one
  // paid call and must not be thrown away over a bound typo.
  const statuses = rawStatuses
    .map((item: unknown) => {
      const s = asRecord(item);
      let status = String(s.status || "Alive").trim();
      if (!["Alive", "Deceased", "Imprisoned", "MIA", "Unknown"].includes(status)) {
        status = "Alive";
      }
      const validFrom = parseChapterInt(s.validFrom, introducedAtChapter);
      const validUntil = parseChapterIntOrNull(s.validUntil);
      return {
        status,
        validFrom,
        validUntil,
        isSensitive: typeof s.isSensitive === "boolean" ? s.isSensitive : status !== "Alive",
      };
    })
    .filter((s) => s.validUntil === null || s.validUntil > s.validFrom);

  if (statuses.length === 0) {
    statuses.push({
      status: "Alive",
      validFrom: introducedAtChapter,
      validUntil: null,
      isSensitive: false,
    });
  }

  const rawRelationships = [
    ...(Array.isArray(raw.relationships) ? raw.relationships : []),
    ...phaseChildren("relationships"),
  ];
  const relationships = rawRelationships
    .map((item: unknown) => {
      const r = asRecord(item);
      // "target" is emitted by some models as a plain string, others as a
      // nested { name } object — both previously fell into the empty-name
      // filter and cost every relationship.
      const rawTarget = r.targetName || r.targetCharacter || r.characterName || r.target || r.name || r.character || r.relatedCharacter || "";
      const targetRecord = rawTarget && typeof rawTarget === "object" ? asRecord(rawTarget) : null;
      const targetName = String(
        targetRecord ? targetRecord.targetName || targetRecord.targetCharacter || targetRecord.characterName || targetRecord.character || targetRecord.name || "" : rawTarget,
      ).trim();
      let relationType = String(r.relationType || r.type || r.relation || "Ally").trim();
      if (/^(?:mysterious|unrevealed)$/i.test(relationType)) relationType = "Unknown";
      if (relationType.toLowerCase() === "connected" || relationType.toLowerCase() === "related") {
        relationType = "Ally";
      }
      const validFrom = parseChapterInt(r.validFrom, introducedAtChapter);
      const validUntil = parseChapterIntOrNull(r.validUntil);
      return {
        targetName,
        relationType,
        validFrom,
        validUntil,
        isSensitive: typeof r.isSensitive === "boolean" ? r.isSensitive : false,
      };
    })
    .filter((r) => r.targetName.length > 0 && (r.validUntil === null || r.validUntil > r.validFrom));

  const rawFactions = [
    ...(Array.isArray(raw.factions) ? raw.factions : []),
    ...phaseChildren("factions"),
  ];
  const factions = rawFactions
    .map((item: unknown) => {
      const f = asRecord(item);
      const factionName = String(f.factionName || f.name || f.faction || "").trim();
      const validFrom = parseChapterInt(f.validFrom, introducedAtChapter);
      const validUntil = parseChapterIntOrNull(f.validUntil);
      return {
        factionName,
        validFrom,
        validUntil,
        isSensitive: typeof f.isSensitive === "boolean" ? f.isSensitive : false,
      };
    })
    .filter((f) => f.factionName.length > 0 && (f.validUntil === null || f.validUntil > f.validFrom));

  return {
    introducedAtChapter,
    // P1.10/P1.14: no usable description means no character lore, whether the
    // model returned a bare {} or only meta/no-info text that was filtered out.
    // Explicit relationships are still usable lore on their own.
    noInfo: descriptions.length === 0 && relationships.length === 0,
    descriptions,
    statuses,
    relationships,
    factions,
  };
}

/**
 * Pemanggilan Google GenAI SDK (Gemini & Gemma).
 * Digunakan untuk order 1 (Gemini utama) dan order 4 (Gemini Gemma).
 */
async function parseWithGoogleGenAI(
  ai: GoogleGenAI,
  models: string[],
  characterName: string,
  userPrompt: string,
  totalChapters: number,
  label: string,
  settings: ExtractionSettings,
): Promise<GeminiParsedCharacter> {
  let lastErr: unknown = null;
  let consecutiveTimeouts = 0;

  for (let i = 0; i < models.length; i++) {
    const rawModel = models[i];
    const model = rawModel.replace(/^(gemini\/|models\/)/, "");
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        console.log(`[${label}] Ekstraksi untuk ${characterName} dengan ${model} (attempt ${attempt})...`);
        const timeoutMs = settings.geminiTimeoutSec * 1000;
        noteLlmAttempt();
        const genPromise = ai.models.generateContent({
          model,
          contents: userPrompt,
          config: {
            systemInstruction: SYSTEM_INSTRUCTION,
            temperature: settings.temperature,
            maxOutputTokens: settings.maxTokens,
            responseMimeType: "application/json",
            responseJsonSchema: GEMINI_CHARACTER_SCHEMA,
          },
        });

        const response = await Promise.race([
          genPromise,
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error(`Gemini timeout (${timeoutMs}ms)`)), timeoutMs)
          ),
        ]);

        const text = response.text?.trim() ?? "";
        if (!text) {
          const finishReason = response.candidates?.[0]?.finishReason;
          throw new Error(`${label} returned empty content on ${model}${finishReason ? ` (finishReason=${finishReason})` : ""}`);
        }
        const parsed = JSON.parse(text);
        const normalized = normalizeGeminiOutput(parsed, totalChapters, characterName);
        noteLlmSuccess();
        console.log(`[${label}] Berhasil: ${characterName} (${normalized.descriptions.length} desc phases, ${normalized.relationships.length} relations)`);
        return normalized;
      } catch (err: unknown) {
        const msg = errMsg(err);
        console.warn(`[${label}] Model ${model} attempt ${attempt} gagal: ${msg}`);
        lastErr = err;
        if (isRegionBlockedMessage(msg)) {
          console.warn(`[${label}] Region IP tidak didukung provider — lewati provider ini...`);
          throw err;
        }
        noteTimeoutIf(msg);
        noteNetworkFailure(msg);
        const timedOut = isTimeoutMessage(msg);
        const quotaHit =
          msg.includes("Quota exceeded") ||
          msg.includes("RESOURCE_EXHAUSTED") ||
          msg.includes("429");

        if (quotaHit) {
          // Quota is tracked per model in practice, so try the next model in the
          // chain instead of abandoning Gemini for this character.
          console.log(`[${label}-Quota] Kuota ${model} habis. Mencoba model Gemini berikutnya...`);
          break;
        }

        if (timedOut) {
          consecutiveTimeouts += 1;
          console.log(`[${label}] ${model} timeout. Mencoba model Gemini berikutnya...`);
          if (consecutiveTimeouts >= 3) {
            console.log(`[${label}] 3 model berturut-turut timeout — koneksi Gemini dianggap mati. Beralih ke provider cadangan...`);
            throw new Error(
              `Semua model ${label} gagal untuk ${characterName}. Error terakhir: ${lastErr instanceof Error ? lastErr.message : String(lastErr)}`,
            );
          }
          break;
        }

        consecutiveTimeouts = 0;
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 1500));
        }
      }
    }
  }
  throw new Error(`Semua model ${label} gagal untuk ${characterName}. Error terakhir: ${lastErr instanceof Error ? lastErr.message : String(lastErr)}`);
}

/**
 * Generic OpenAI-compatible provider (Groq, OpenRouter, or any custom
 * baseUrl from /admin/settings). POST {baseUrl}/chat/completions, json_object.
 * 429 → wait + retry same model (up to 3); other errors → next model.
 */
export async function parseWithOpenAICompatible(
  baseUrl: string,
  apiKey: string,
  models: string[],
  characterName: string,
  userPrompt: string,
  totalChapters: number,
  label: string,
  settings: ExtractionSettings,
): Promise<GeminiParsedCharacter> {
  const url = `${baseUrl.replace(/\/+$/, "")}/chat/completions`;
  // Compact very long prompts (wikitext sits at the end) to stay in TPM limits.
  // Budget is admin-configurable (/admin/settings); raise for richer lore at
  // the cost of TPM headroom and latency on free tiers.
  const prompt = userPrompt.length > settings.promptChars ? userPrompt.slice(0, settings.promptChars) + "\n...(truncated for context)" : userPrompt;
  let lastErr: unknown = null;
  for (const model of models) {
    const capKey = dailyCapKey(baseUrl, model);
    if (isDailyCapCoolingDown(capKey)) {
      console.warn(`[${label}] Melewati ${model} (cooldown daily_cap hingga UTC midnight).`);
      continue;
    }
    for (let attempt = 1; attempt <= 3; attempt++) {
      let response: Response;
      try {
        noteLlmAttempt();
        // ponytail: max_tokens bounds runaway generations (free models can
        // ramble to 5000+ tokens = 2min+); admin-configurable in
        // /admin/settings. Reasoning models spend part of the cap thinking.
        // Free-tier calls legitimately take ~70–130s; the timeout above the
        // helper kills only true hangs. postJsonIPv4 (not fetch): see its
        // doc comment — undici ETIMEDOUTs against Freepi-class hosts.
        response = await postJsonIPv4(
          url,
          { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
          JSON.stringify({
            model,
            messages: [
              { role: "system", content: SYSTEM_INSTRUCTION + OUTPUT_SCHEMA_CONTRACT },
              { role: "user", content: prompt },
            ],
            response_format: { type: "json_object" },
            temperature: settings.temperature,
            max_tokens: settings.maxTokens,
          }),
          settings.requestTimeoutSec * 1000,
        );
      } catch (err) {
        lastErr = err;
        // Master plan 1.6/T2: every attempt must leave a log line with the
        // same [label] shape as the synthesis path — network errors were
        // previously swallowed silently here and broke attempt counts.
        const msg = errMsg(err);
        noteTimeoutIf(msg);
        noteNetworkFailure(msg);
        console.warn(`[${label}] Model ${model} attempt ${attempt} gagal: ${msg}`);
        break; // network error → next model
      }
      if (response.status === 429) {
        const errText = await response.text().catch(() => "");
        let errJson: { error?: { message?: string } } = {};
        try {
          errJson = JSON.parse(errText) as { error?: { message?: string } };
        } catch {}
        lastErr = new Error(`${label} API error (429) on ${model}: ${errText}`);
        if (isDailyCapMessage(errText)) {
          noteDailyCapCooldown(capKey);
          console.warn(`[${label}] Kuota harian ${model} habis — cooldown hingga UTC midnight, lanjut ke model/provider berikutnya...`);
          break;
        }
        const waitMatch = errJson.error?.message?.match(/in (\d+(?:\.\d+)?s)/);
        const waitSec = waitMatch ? Math.ceil(parseFloat(waitMatch[1])) + 2 : 15;
        console.log(`[${label}] Rate-limited pada ${model}. Menunggu ${waitSec} detik (attempt ${attempt}/3)...`);
        await new Promise((r) => setTimeout(r, waitSec * 1000));
        continue;
      }
      if (!response.ok) {
        const errText = await response.text().catch(() => "");
        console.warn(`[${label}] Model ${model} gagal (${response.status}): ${errText}`);
        lastErr = new Error(`${label} API error (${response.status}) on ${model}: ${errText}`);
        if (isRegionBlockedMessage(errText)) {
          console.warn(`[${label}] Region IP tidak didukung provider — lewati provider ini...`);
          throw lastErr;
        }
        break; // next model
      }
      const data = await response.json();
      const rawContent = data.choices?.[0]?.message?.content;
      const content = typeof rawContent === "string" ? rawContent.trim() : "";
      if (!content) {
        // Empty completion (observed on free reasoning models: finish_reason
        // "stop" with 0 completion tokens). Falling back to "{}" would
        // normalize into a fabricated stub description/status persisted as
        // real lore — fail over to the next model instead.
        console.warn(`[${label}] Model ${model} mengembalikan content kosong untuk ${characterName}. Lanjut ke model berikutnya...`);
        lastErr = new Error(`${label} returned empty content on ${model}`);
        break;
      }
      let parsed: unknown;
      try { parsed = JSON.parse(content); } catch (err) {
        console.warn(`[${label}] Model ${model} mengembalikan JSON tidak valid untuk ${characterName}: ${errMsg(err)}`);
        lastErr = err;
        break;
      }
      const normalized = normalizeGeminiOutput(parsed, totalChapters, characterName);
      noteLlmSuccess();
      console.log(`[${label}] Berhasil: ${characterName} (${normalized.descriptions.length} desc phases, ${normalized.relationships.length} relations)`);
      return normalized;
    }
  }
  throw new Error(`Semua model ${label} gagal untuk ${characterName}. Error terakhir: ${lastErr instanceof Error ? lastErr.message : String(lastErr)}`);
}

/**
 * Global LLM request counter (plan 2.1): one "call" in enrich-all can fan
 * out to many provider/model attempts. Incremented before every real
 * request; an optional absolute limit makes noteLlmAttempt throw instead of
 * issuing request N+1, so an attempts cap bounds real spend, not characters.
 */
let llmRequestAttempts = 0;
let llmAttemptLimit = Number.POSITIVE_INFINITY;
let llmTimeouts = 0;

/** Master plan 1.6/T10: timeouts must be countable in the batch summary.
 *  Recognize every spelling any provider produces: "timed out after …ms"
 *  (postJsonIPv4), bare "timed out" (Sandbase/Kilo), "timeout" (Gemini
 *  races), ETIMEDOUT (raw sockets), TimeoutError (AbortSignal.timeout). */
export function isTimeoutMessage(msg: string): boolean {
  return /timed?\s*out|ETIMEDOUT|TimeoutError/i.test(msg);
}

/** Permanent provider-region rejection (Gemini FAILED_PRECONDITION, TokenHarbor
 *  region_blocked). Retrying other models on the same provider wastes budget. */
export function isRegionBlockedMessage(msg: string): boolean {
  return /User location is not supported|FAILED_PRECONDITION|region_blocked/i.test(msg);
}

/** Per-user daily spending/request cap (e.g. Freepi 429 daily_cap). Repeating
 *  the same model on subsequent characters wastes budget until UTC midnight. */
export function isDailyCapMessage(msg: string): boolean {
  return /daily[_ ]cap|resets at UTC midnight/i.test(msg);
}

const modelDailyCapUntil = new Map<string, number>();

function dailyCapKey(baseUrl: string, model: string): string {
  return `${baseUrl.replace(/\/+$/, "").toLowerCase()}|${model.toLowerCase()}`;
}

function nextUtcMidnightMs(now = Date.now()): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
}

function isDailyCapCoolingDown(key: string): boolean {
  const until = modelDailyCapUntil.get(key) ?? 0;
  if (until > Date.now()) return true;
  if (until > 0) modelDailyCapUntil.delete(key);
  return false;
}

function noteDailyCapCooldown(key: string): void {
  modelDailyCapUntil.set(key, nextUtcMidnightMs());
}

export function resetDailyCapCooldowns(): void {
  modelDailyCapUntil.clear();
}

export function noteTimeoutIf(msg: string): void {
  if (isTimeoutMessage(msg)) llmTimeouts++;
}

export function getLlmTimeouts(): number {
  return llmTimeouts;
}

/** P0 (batch10-followup N1): transport failures must trip one shared circuit,
 *  not burn the whole attempts cap provider by provider. ETIMEDOUT is included
 *  per plan P0.1; repeated provider timeouts are just as unproductive as DNS
 *  failures and still reset on the next successful parse. */
export function isNetworkFailureMessage(msg: string): boolean {
  return /EAI_AGAIN|ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|fetch failed/i.test(msg);
}
let networkFailures = 0;
let consecutiveNetworkFailures = 0;
export const NETWORK_ABORT_THRESHOLD = 12;
export function noteNetworkFailure(msg: string): void {
  if (!isNetworkFailureMessage(msg)) return;
  networkFailures++;
  consecutiveNetworkFailures++;
  if (consecutiveNetworkFailures >= NETWORK_ABORT_THRESHOLD) {
    throw new Error(`LLM network unavailable (${consecutiveNetworkFailures} consecutive network failures)`);
  }
}
export function noteLlmSuccess(): void { consecutiveNetworkFailures = 0; }
export function getNetworkFailures(): number { return networkFailures; }
export function getConsecutiveNetworkFailures(): number { return consecutiveNetworkFailures; }
export function resetNetworkFailures(): void { networkFailures = 0; consecutiveNetworkFailures = 0; }
export function isNetworkAbortError(err: unknown): boolean {
  return err instanceof Error && err.message.startsWith("LLM network unavailable");
}

export function resetLlmTimeouts(): void {
  llmTimeouts = 0;
}

export function getLlmRequestAttempts(): number {
  return llmRequestAttempts;
}

export function resetLlmRequestAttempts(): void {
  llmRequestAttempts = 0;
}

export function setLlmAttemptLimit(limit: number | null): void {
  llmAttemptLimit = limit ?? Number.POSITIVE_INFINITY;
}

export function noteLlmAttempt(): void {
  llmRequestAttempts++;
  if (llmRequestAttempts > llmAttemptLimit) {
    throw new Error(`LLM attempt budget exhausted (${llmAttemptLimit})`);
  }
}

export async function parseCharacterWikitext(
  wikitext: string,
  characterName: string,
  chapterNumberingSource: string,
  totalChapters: number,
): Promise<GeminiParsedCharacter> {
  const providers = (await getAiProviders()).filter((p) => p.enabled && p.apiKey && p.models.length > 0);

  if (providers.length === 0) {
    throw new Error("Tidak ada AI provider aktif berkunci. Atur di /admin/settings atau env (GEMINI_API_KEY/GROQ_API_KEY/OPENROUTER_API_KEY).");
  }

  const userPrompt = `Character: ${characterName}
Chapter numbering system: ${chapterNumberingSource}
Total chapters in series: ${totalChapters}

Raw wikitext:
${wikitext}`;

  const settings = await getExtractionSettings();

  let lastError: unknown;
  // Provider chain order/models/keys come from /admin/settings (DB), env as
  // fallback. Add/reorder providers there — no code change needed here.
  for (const provider of providers) {
    console.log(`[LLM] Mencoba provider ${provider.label} (${provider.models.join(" -> ")})...`);
    try {
      if (provider.kind === "gemini") {
        const ai = new GoogleGenAI({ apiKey: provider.apiKey! });
        return await parseWithGoogleGenAI(ai, provider.models, characterName, userPrompt, totalChapters, provider.label, settings);
      }
      const baseUrl = provider.baseUrl || "https://api.groq.com/openai/v1";
      return await parseWithOpenAICompatible(baseUrl, provider.apiKey!, provider.models, characterName, userPrompt, totalChapters, provider.label, settings);
    } catch (err: unknown) {
      console.warn(`[LLM] Provider ${provider.label} gagal: ${errMsg(err)}. Beralih ke provider berikutnya...`);
      lastError = err;
    }
  }

  throw new Error(`Semua provider LLM (${providers.map((p) => p.label).join(", ")}) gagal. Error terakhir: ${lastError instanceof Error ? lastError.message : String(lastError)}`);
}

/**
 * Run a caller-built prompt through the same admin-configured provider chain
 * (DB AiProviderConfig via getAiProviders, env fallback) as
 * parseCharacterWikitext. Used by lore-synthesis fallbacks, which previously
 * read GEMINI_API_KEY/GROQ_API_KEY from env directly and ignored every other
 * provider configured in /admin/settings. Attempts count via noteLlmAttempt;
 * empty completions fail over to the next model, never fabricated.
 */
export async function parsePromptWithProviders(
  systemPrompt: string,
  userPrompt: string,
  totalChapters: number,
  characterName = "",
): Promise<GeminiParsedCharacter> {
  const providers = (await getAiProviders()).filter((p) => p.enabled && p.apiKey && p.models.length > 0);
  if (providers.length === 0) {
    throw new Error("Tidak ada AI provider aktif berkunci. Atur di /admin/settings atau env (GEMINI_API_KEY/GROQ_API_KEY/OPENROUTER_API_KEY).");
  }
  const settings = await getExtractionSettings();
  const stripFences = (t: string) =>
    t.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "");

  let lastError: unknown;
  for (const provider of providers) {
    // Master plan 1.6/T2: same "[LLM] Mencoba provider …" line as the
    // wikitext path, so synthesis attempts are countable in batch logs.
    console.log(`[LLM] Mencoba provider ${provider.label} (${provider.models.join(" -> ")})...`);
    for (const rawModel of provider.models) {
      const model = rawModel.replace(/^(gemini\/|models\/)/, "");
      const openaiBaseUrl = provider.kind === "gemini" ? "" : (provider.baseUrl || "https://api.groq.com/openai/v1");
      const capKey = openaiBaseUrl ? dailyCapKey(openaiBaseUrl, model) : "";
      if (capKey && isDailyCapCoolingDown(capKey)) {
        console.warn(`[${provider.label}] Melewati ${model} (cooldown daily_cap hingga UTC midnight).`);
        continue;
      }
      try {
        noteLlmAttempt();
        let text: string;
        if (provider.kind === "gemini") {
          const ai = new GoogleGenAI({ apiKey: provider.apiKey! });
          const timeoutMs = settings.geminiTimeoutSec * 1000;
          const genPromise = ai.models.generateContent({
            model,
            contents: userPrompt,
            config: {
              systemInstruction: systemPrompt,
              temperature: settings.temperature,
              maxOutputTokens: settings.maxTokens,
              responseMimeType: "application/json",
            },
          });
          const res = await Promise.race([
            genPromise,
            new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error(`Gemini timeout (${timeoutMs}ms)`)), timeoutMs),
            ),
          ]);
          text = stripFences(res.text ?? "");
        } else {
          const response = await postJsonIPv4(
            `${openaiBaseUrl.replace(/\/+$/, "")}/chat/completions`,
            { Authorization: `Bearer ${provider.apiKey}`, "Content-Type": "application/json" },
            JSON.stringify({
              model,
              messages: [
                { role: "system", content: systemPrompt },
                { role: "user", content: userPrompt },
              ],
              response_format: { type: "json_object" },
              temperature: settings.temperature,
              max_tokens: settings.maxTokens,
            }),
            settings.requestTimeoutSec * 1000,
          );
          if (!response.ok) {
            const errText = await response.text().catch(() => "");
            if (response.status === 429 && isDailyCapMessage(errText)) {
              noteDailyCapCooldown(capKey);
            }
            throw new Error(`${provider.label} API error (${response.status}) on ${model}: ${errText}`);
          }
          const data = await response.json();
          const rawContent = data.choices?.[0]?.message?.content;
          text = typeof rawContent === "string" ? stripFences(rawContent) : "";
        }
        if (!text) throw new Error(`${provider.label} returned empty content on ${model}`);
        const normalized = normalizeGeminiOutput(JSON.parse(text), totalChapters, characterName);
        noteLlmSuccess();
        console.log(`[${provider.label}] Berhasil: ${normalized.descriptions.length} desc phases, ${normalized.relationships.length} relations`);
        return normalized;
      } catch (err: unknown) {
        // Attempt-budget exhaustion is not a model failure: stop immediately.
        if (err instanceof Error && err.message.startsWith("LLM attempt budget exhausted")) throw err;
        const msg = errMsg(err);
        noteTimeoutIf(msg);
        noteNetworkFailure(msg);
        // Master plan 1.6/T2: unified [label] prefix (was [Synth:label]),
        // identical shape to the wikitext extraction path.
        console.warn(`[${provider.label}] Model ${model} gagal: ${msg}. Lanjut ke model/provider berikutnya...`);
        lastError = err;
        if (isRegionBlockedMessage(msg)) {
          console.warn(`[${provider.label}] Region IP tidak didukung provider — lewati semua model provider ini...`);
          break;
        }
      }
    }
  }
  throw new Error(
    `Semua provider LLM (${providers.map((p) => p.label).join(", ")}) gagal. Error terakhir: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
  );
}
