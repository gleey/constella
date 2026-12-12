/**
 * POST /api/admin/drafts/[id]/approve
 *
 * PRD 4.C step 5: Approve draft → move data to active tables.
 * Guards:
 * - Reject if draft.reviewedAt already set (idempotency)
 * - Reject if unresolvedNames not empty
 * - Validate all temporal bounds before writing
 */

import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { validateTemporalBounds, TemporalValidationError } from "@/lib/temporal";
import { resolveCharacterName, resolveFactionName } from "@/lib/name-resolution";
import type { GeminiParsedCharacter } from "@/lib/gemini";
import { requireAdmin } from "@/lib/admin-auth";
import { clampChapter, lastAppearanceAfterDebut } from "@/lib/character-timeline";
import { recordProvenanceTx, asProvenanceSource, type ProvenanceSource } from "@/lib/provenance";

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, ctx: RouteContext) {
  const denied = requireAdmin(req);
  if (denied) return denied;

  const { id } = await ctx.params;

  const draft = await prisma.draftIngestion.findUnique({ where: { id } });
  if (!draft) return NextResponse.json({ error: "Draft not found" }, { status: 404 });

  // Idempotency guard
  if (draft.reviewedAt) {
    return NextResponse.json(
      { error: "Draft already approved. Reject to prevent duplicate rows." },
      { status: 409 },
    );
  }

  // Block if unresolved names remain
  if (draft.unresolvedNames.length > 0) {
    return NextResponse.json(
      { error: "Cannot approve: unresolved names remain", unresolvedNames: draft.unresolvedNames },
      { status: 422 },
    );
  }

  if (draft.status === "REJECTED") {
    return NextResponse.json({ error: "Draft is rejected" }, { status: 409 });
  }

  const parsed = draft.parsedJson as unknown as GeminiParsedCharacter;

  // Find the character this draft belongs to
  const character = await prisma.character.findFirst({
    where: { mediaId: draft.mediaId, name: draft.characterName },
    include: { media: { select: { totalChapters: true } } },
  });
  if (!character) {
    return NextResponse.json(
      { error: `Character "${draft.characterName}" not found in media` },
      { status: 404 },
    );
  }

  // Load all characters and factions for name resolution
  const allCharacters = await prisma.character.findMany({
    where: { mediaId: draft.mediaId },
    select: { id: true, name: true, aliases: true },
  });
  const allFactions = await prisma.faction.findMany({
    where: { mediaId: draft.mediaId },
    select: { id: true, name: true },
  });

  // Validate all temporal bounds first
  try {
    for (const d of parsed.descriptions) {
      validateTemporalBounds(d.validFrom, d.validUntil);
    }
    for (const s of parsed.statuses) {
      validateTemporalBounds(s.validFrom, s.validUntil);
    }
    for (const r of parsed.relationships) {
      validateTemporalBounds(r.validFrom, r.validUntil);
    }
    for (const f of parsed.factions) {
      validateTemporalBounds(f.validFrom, f.validUntil);
    }
  } catch (err) {
    if (err instanceof TemporalValidationError) {
      return NextResponse.json({ error: err.message }, { status: 422 });
    }
    throw err;
  }

  // Atomic transaction + conditional claim prevents concurrent double-approve.
  try {
    await prisma.$transaction(async (tx) => {
      const claim = await tx.draftIngestion.updateMany({
        where: { id, reviewedAt: null, status: { not: "REJECTED" } },
        data: { status: "APPROVED", reviewedAt: new Date() },
      });
      if (claim.count === 0) {
        throw new Error("ALREADY_REVIEWED");
      }

      // Update character's introducedAtChapter — nilai dari parse LLM, terverifikasi.
      // Wiki chapter numbers can exceed the catalog's last chapter; clamp so the
      // debut is reachable from the slider instead of hiding the character forever.
      const introducedAtChapter = clampChapter(
        parsed.introducedAtChapter,
        character.media.totalChapters,
      );
      await tx.character.update({
        where: { id: character.id },
        data: {
          introducedAtChapter,
          lastAppearanceChapter: lastAppearanceAfterDebut(
            introducedAtChapter,
            character.lastAppearanceChapter,
          ),
          debutKnown: true,
        },
      });

      // Provenance (plan 1.4): record where each approved field came from,
      // atomically inside this tx. Source stored on the draft at ingest
      // time; legacy drafts without one fall back to wikitext presence.
      const provSource: ProvenanceSource =
        asProvenanceSource(draft.source) ?? (draft.rawWikitext ? "fandom" : "synthesis");
      await recordProvenanceTx(tx, character.id, provSource, "debut");

      // Write descriptions
      if (parsed.descriptions.length > 0) {
        await tx.characterDescription.createMany({
          data: parsed.descriptions.map((d) => ({
            characterId: character.id,
            text: d.text,
            validFrom: d.validFrom,
            validUntil: d.validUntil,
            isSensitive: d.isSensitive,
          })),
        });
        await recordProvenanceTx(tx, character.id, provSource, "description");
      }

      // Write statuses
      if (parsed.statuses.length > 0) {
        await tx.characterStatus.createMany({
          data: parsed.statuses.map((s) => ({
            characterId: character.id,
            status: s.status,
            validFrom: s.validFrom,
            validUntil: s.validUntil,
            isSensitive: s.isSensitive,
          })),
        });
        await recordProvenanceTx(tx, character.id, provSource, "status");
      }

      // Write relationships (resolve names again to get IDs)
      for (const r of parsed.relationships) {
        const targetId = resolveCharacterName(r.targetName, allCharacters);
        if (!targetId) continue; // should not happen — names were resolved already

        await tx.relationship.create({
          data: {
            mediaId: draft.mediaId,
            sourceCharacterId: character.id,
            targetCharacterId: targetId,
            relationType: r.relationType,
            validFrom: r.validFrom,
            validUntil: r.validUntil,
            isSensitive: r.isSensitive,
          },
        });
        await recordProvenanceTx(tx, character.id, provSource, "relationship");
      }

      // Write faction memberships (upsert factions if needed)
      for (const f of parsed.factions) {
        let factionId = resolveFactionName(f.factionName, allFactions);

        if (!factionId) {
          // Create faction — this happens when Gemini finds factions not yet in DB
          const newFaction = await tx.faction.create({
            data: {
              mediaId: draft.mediaId,
              name: f.factionName,
              introducedAtChapter: f.validFrom,
            },
          });
          factionId = newFaction.id;
          allFactions.push({ id: newFaction.id, name: newFaction.name });
        }

        await tx.factionMembership.create({
          data: {
            factionId,
            characterId: character.id,
            validFrom: f.validFrom,
            validUntil: f.validUntil,
            isSensitive: f.isSensitive,
          },
        });
        await recordProvenanceTx(tx, character.id, provSource, "faction");
      }
    });
  } catch (err) {
    if (err instanceof Error && err.message === "ALREADY_REVIEWED") {
      return NextResponse.json(
        { error: "Draft already approved. Reject to prevent duplicate rows." },
        { status: 409 },
      );
    }
    console.error("Approve draft error:", err);
    return NextResponse.json({ error: "Failed to approve draft" }, { status: 500 });
  }

  return NextResponse.json({ success: true, characterId: character.id });
}
