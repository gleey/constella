/**
 * /api/admin/characters
 *
 * GET  ?mediaId=...  — characters of a series, with the fields the admin
 *                      character editor needs (debut, last appearance,
 *                      description and status phases).
 * PATCH { id, ...fields } — fix a character after AI lore was approved.
 */

import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/admin-auth";

export async function GET(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;

  const mediaId = new URL(req.url).searchParams.get("mediaId");
  if (!mediaId) return NextResponse.json({ error: "mediaId required" }, { status: 400 });

  const characters = await prisma.character.findMany({
    where: { mediaId },
    select: {
      id: true,
      name: true,
      aliases: true,
      imageUrl: true,
      introducedAtChapter: true,
      lastAppearanceChapter: true,
      debutKnown: true,
      isProtagonist: true,
      descriptions: {
        select: { id: true, text: true, validFrom: true, validUntil: true, isSensitive: true },
        orderBy: { validFrom: "asc" },
      },
      statuses: {
        select: { id: true, status: true, validFrom: true, validUntil: true, isSensitive: true },
        orderBy: { validFrom: "asc" },
      },
    },
    orderBy: { name: "asc" },
  });

  return NextResponse.json(characters);
}

interface PhaseInput {
  text?: unknown;
  status?: unknown;
  validFrom?: unknown;
  validUntil?: unknown;
  isSensitive?: unknown;
}

function isChapter(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1;
}

function optionalChapter(value: unknown): number | null | undefined {
  if (value === null) return null;
  if (isChapter(value)) return value;
  return undefined;
}

export async function PATCH(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;

  const body = await req.json().catch(() => null);
  if (!body || typeof body.id !== "string") {
    return NextResponse.json({ error: "id required" }, { status: 400 });
  }

  const character = await prisma.character.findUnique({
    where: { id: body.id },
    select: { id: true, mediaId: true, introducedAtChapter: true, lastAppearanceChapter: true, media: { select: { totalChapters: true } } },
  });
  if (!character) return NextResponse.json({ error: "Character not found" }, { status: 404 });

  const totalChapters = character.media.totalChapters;
  const data: Record<string, unknown> = {};

  if (body.name !== undefined) {
    const name = String(body.name).trim();
    if (!name) return NextResponse.json({ error: "Nama tidak boleh kosong" }, { status: 400 });
    data.name = name;
  }
  if (body.aliases !== undefined) {
    if (!Array.isArray(body.aliases)) return NextResponse.json({ error: "aliases harus array" }, { status: 400 });
    data.aliases = body.aliases.map((a: unknown) => String(a).trim()).filter(Boolean);
  }
  if (body.imageUrl !== undefined) data.imageUrl = String(body.imageUrl).trim();
  if (body.debutKnown !== undefined) data.debutKnown = Boolean(body.debutKnown);
  if (body.isProtagonist !== undefined) data.isProtagonist = Boolean(body.isProtagonist);

  const introduced = optionalChapter(body.introducedAtChapter);
  if (body.introducedAtChapter !== undefined) {
    if (introduced === undefined || introduced === null || introduced > totalChapters) {
      return NextResponse.json({ error: `Debut chapter harus 1..${totalChapters}` }, { status: 400 });
    }
    data.introducedAtChapter = introduced;
  }

  if (body.lastAppearanceChapter !== undefined) {
    const last = optionalChapter(body.lastAppearanceChapter);
    if (last === undefined) {
      return NextResponse.json({ error: "Last appearance chapter tidak valid" }, { status: 400 });
    }
    if (last !== null && (last > totalChapters || last < (introduced ?? character.introducedAtChapter))) {
      return NextResponse.json(
        { error: `Last appearance harus antara debut dan ${totalChapters}` },
        { status: 400 },
      );
    }
    data.lastAppearanceChapter = last;
  }

  if (
    introduced !== undefined &&
    introduced !== null &&
    body.lastAppearanceChapter === undefined &&
    character.lastAppearanceChapter !== null &&
    character.lastAppearanceChapter < introduced
  ) {
    return NextResponse.json(
      { error: "Update the last appearance together with the later debut chapter" },
      { status: 400 },
    );
  }

  const descriptionRows = Array.isArray(body.descriptions) ? (body.descriptions as PhaseInput[]) : null;
  if (descriptionRows) {
    for (const row of descriptionRows) {
      if (typeof row.text !== "string" || !row.text.trim()) {
        return NextResponse.json({ error: "Teks deskripsi tidak boleh kosong" }, { status: 400 });
      }
      if (!isChapter(row.validFrom) || row.validFrom > totalChapters) {
        return NextResponse.json({ error: `validFrom deskripsi harus 1..${totalChapters}` }, { status: 400 });
      }
      const until = optionalChapter(row.validUntil ?? null);
      if (until === undefined || (until !== null && until <= row.validFrom)) {
        return NextResponse.json({ error: "validUntil harus lebih besar dari validFrom" }, { status: 400 });
      }
    }
  }

  const statusRows = Array.isArray(body.statuses) ? (body.statuses as PhaseInput[]) : null;
  if (statusRows) {
    for (const row of statusRows) {
      if (typeof row.status !== "string" || !row.status.trim()) {
        return NextResponse.json({ error: "Status tidak boleh kosong" }, { status: 400 });
      }
      if (!isChapter(row.validFrom) || row.validFrom > totalChapters) {
        return NextResponse.json({ error: `validFrom status harus 1..${totalChapters}` }, { status: 400 });
      }
      const until = optionalChapter(row.validUntil ?? null);
      if (until === undefined || (until !== null && until <= row.validFrom)) {
        return NextResponse.json({ error: "validUntil harus lebih besar dari validFrom" }, { status: 400 });
      }
    }
  }

  await prisma.$transaction(async (tx) => {
    if (Object.keys(data).length > 0) {
      await tx.character.update({ where: { id: character.id }, data });
    }
    if (descriptionRows) {
      await tx.characterDescription.deleteMany({ where: { characterId: character.id } });
      if (descriptionRows.length > 0) {
        await tx.characterDescription.createMany({
          data: descriptionRows.map((row) => ({
            characterId: character.id,
            text: String(row.text).trim(),
            validFrom: row.validFrom as number,
            validUntil: (row.validUntil ?? null) as number | null,
            isSensitive: Boolean(row.isSensitive),
          })),
        });
      }
    }
    if (statusRows) {
      await tx.characterStatus.deleteMany({ where: { characterId: character.id } });
      if (statusRows.length > 0) {
        await tx.characterStatus.createMany({
          data: statusRows.map((row) => ({
            characterId: character.id,
            status: String(row.status).trim(),
            validFrom: row.validFrom as number,
            validUntil: (row.validUntil ?? null) as number | null,
            isSensitive: Boolean(row.isSensitive),
          })),
        });
      }
    }
  });

  return NextResponse.json({ success: true, id: character.id });
}
