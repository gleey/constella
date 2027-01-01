/**
 * Targeted lore-integrity cleanup (integrity plan §4 follow-up).
 *
 * Three verified defect classes, each idempotent and dry-run by default:
 *
 *  1. misattributedNew — batch30 wrote "Usato ..." text onto Amako/Aruku
 *     (The Wrong Way to Use Healing Magic) because the old ownership guard
 *     did not strip paren qualifiers from "Usato (ウサト)". Guard fixed in
 *     326790d; this removes the 2 surviving rows.
 *
 *  2. webtoon phantom roster — 35 characters copied across 39 media via
 *     bare `webtoon.fandom.com#<Page>` hub targets. These rows have NO
 *     provenance and NO real descriptions. Fetcher guard fixed in 326790d;
 *     this deletes the empty husk rows (and their template-only stubs).
 *
 *  3. misattributedLegacy — pre-guard rows where the description text names
 *     a different character as its subject. Detected via the shared
 *     findForeignDescriptionOwner helper; only rows whose text provably
 *     belongs to a sibling character are removed.
 *
 *  4. hubCrossSeries — shared-wiki pages for other series imported as cast
 *     of Karina's Last Days (asurascans#The_Time_of_the_Terminally_ill_Extra).
 *     Guard fixed in e27a2e6; this deletes only rows whose text matches the
 *     foreign series.
 *
 * Usage:
 *   npx tsx -r dotenv/config scripts/cleanup-lore-integrity.ts            # dry-run
 *   npx tsx -r dotenv/config scripts/cleanup-lore-integrity.ts --apply    # persist
 *   npx tsx -r dotenv/config scripts/cleanup-lore-integrity.ts --only=misattributedNew
 */

import fs from "node:fs";
import path from "node:path";
import { prisma } from "../src/lib/prisma";
import {
  buildIdentityEntries,
  findForeignDescriptionOwner,
} from "../src/lib/name-resolution";
import { isMultiSeriesWiki, isHubWiki } from "../src/lib/fandom";
import { isEmptyWrongWikiHusk } from "../src/lib/data-cleanup-guards";

const APPLY = process.argv.includes("--apply");
const ONLY = process.argv.find((a) => a.startsWith("--only="))?.split("=")[1];

const REAL_DESC_WHERE = {
  NOT: [
    { text: { startsWith: "[" } },
    { text: { contains: "belum tersedia" } },
    { text: { contains: "no information" } },
  ],
};

function log(msg: string) {
  console.log(`${APPLY ? "[APPLY]" : "[DRY]"} ${msg}`);
}

// ---------------------------------------------------------------------------
// 1. misattributedNew — verified batch30 Usato rows
// ---------------------------------------------------------------------------
async function cleanMisattributedNew() {
  log("=== misattributedNew: Usato text on Amako/Aruku ===");
  const media = await prisma.media.findFirst({
    where: { title: { contains: "Wrong Way to Use Healing Magic", mode: "insensitive" } },
  });
  if (!media) { log("  media not found — skip"); return; }

  const chars = await prisma.character.findMany({
    where: { mediaId: media.id, name: { in: ["Amako", "Aruku"] } },
    include: { descriptions: true },
  });
  const usato = await prisma.character.findFirst({
    where: { mediaId: media.id, name: { startsWith: "Usato" } },
  });
  if (!usato) { log("  Usato not found — skip"); return; }

  const entries = [usato, ...chars].flatMap(buildIdentityEntries);
  let removed = 0;
  for (const ch of chars) {
    for (const d of ch.descriptions) {
      const owner = findForeignDescriptionOwner(
        { id: ch.id, name: ch.name, aliases: ch.aliases },
        d.text,
        entries,
      );
      if (owner && owner.id === usato.id) {
        log(`  DELETE desc on ${ch.name} (${d.id}): "${d.text.slice(0, 80)}..." (owned by Usato)`);
        if (APPLY) await prisma.characterDescription.delete({ where: { id: d.id } });
        removed++;
      }
    }
  }
  log(`  misattributedNew: ${removed} rows ${APPLY ? "deleted" : "would delete"}`);
}

// ---------------------------------------------------------------------------
// 2. webtoon phantom roster — empty husks from bare hub targets
// ---------------------------------------------------------------------------
async function cleanWebtoonPhantomRoster() {
  log("=== webtoon phantom roster: empty husks across unrelated media ===");
  // Find characters that share the exact same name+imageUrl across ≥3
  // unrelated media, have zero real descriptions, and zero provenance.
  const candidates = await prisma.character.findMany({
    where: {
      descriptions: { none: REAL_DESC_WHERE },
      sourceProvenance: { none: {} },
      imageUrl: { not: "" },
    },
    select: {
      id: true, name: true, imageUrl: true, mediaId: true,
      media: { select: { title: true, wikiHost: true } },
      _count: { select: { descriptions: true, sourceProvenance: true } },
    },
  });

  // Group by (name, imageUrl) — same person copied across media.
  const groups = new Map<string, typeof candidates>();
  for (const c of candidates) {
    const key = `${c.name.toLowerCase().trim()}\0${c.imageUrl}`;
    const arr = groups.get(key) ?? [];
    arr.push(c);
    groups.set(key, arr);
  }

  let removed = 0;
  const mediaAffected = new Set<string>();
  for (const [, members] of groups) {
    // Only groups spanning ≥3 distinct media are phantom rosters.
    const mediaIds = new Set(members.map((m) => m.mediaId));
    if (mediaIds.size < 3) continue;
    // Match either a media with a bare hub wikiHost OR an image hosted on a known hub wiki
    // (covers previously cleared wikiHost=null rows from the old webtoon phantom roster leak).
    const hasHubOrigin = members.some((m) => {
      const wh = m.media.wikiHost;
      if (wh) {
        const target = wh.replace(/\.fandom\.com$/, "");
        if (!target.includes("#") && (isHubWiki(target) || isMultiSeriesWiki(target))) {
          return true;
        }
      }
      const imgHost = /^https?:\/\/static\.wikia\.nocookie\.net\/([^/]+)\/images\//i.exec(m.imageUrl)?.[1];
      return Boolean(imgHost && (isHubWiki(imgHost) || isMultiSeriesWiki(imgHost)));
    });
    if (!hasHubOrigin) continue;

    for (const m of members) {
      // Safety: never delete a row that gained real lore since the audit.
      if (m._count.descriptions > 0) {
        log(`  KEEP ${m.name} in "${m.media.title}" — has ${m._count.descriptions} descriptions`);
        continue;
      }
      log(`  DELETE husk ${m.name} in "${m.media.title}" (${m.id})`);
      if (APPLY) {
        await prisma.characterDescription.deleteMany({ where: { characterId: m.id } });
        await prisma.characterStatus.deleteMany({ where: { characterId: m.id } });
        await prisma.factionMembership.deleteMany({ where: { characterId: m.id } });
        await prisma.relationship.deleteMany({
          where: { OR: [{ sourceCharacterId: m.id }, { targetCharacterId: m.id }] },
        });
        await prisma.characterSourceProvenance.deleteMany({ where: { characterId: m.id } });
        await prisma.character.delete({ where: { id: m.id } });
      }
      removed++;
      mediaAffected.add(m.media.title);
    }
  }
  log(`  webtoon phantom: ${removed} husks across ${mediaAffected.size} media ${APPLY ? "deleted" : "would delete"}`);
}

// ---------------------------------------------------------------------------
// 3. misattributedLegacy — description text names a sibling character
// ---------------------------------------------------------------------------
async function cleanMisattributedLegacy() {
  log("=== misattributedLegacy: descriptions owned by a sibling character ===");
  const mediaList = await prisma.media.findMany({
    select: { id: true, title: true },
  });
  let removed = 0;
  for (const media of mediaList) {
    const chars = await prisma.character.findMany({
      where: { mediaId: media.id },
      include: { descriptions: { where: REAL_DESC_WHERE } },
    });
    if (chars.length < 2) continue;
    const entries = chars.flatMap(buildIdentityEntries);
    for (const ch of chars) {
      for (const d of ch.descriptions) {
        const owner = findForeignDescriptionOwner(
          { id: ch.id, name: ch.name, aliases: ch.aliases },
          d.text,
          entries,
        );
        if (!owner || owner.id === ch.id) continue;
        // Conservative filter: only remove when the description's own
        // character is NOT mentioned anywhere in the text. If the text says
        // "Kim Gong-ja resurrects Sylvia ..." on Sylvia's row, that is a
        // valid description about Sylvia — not a misattribution.
        const selfMentioned = buildIdentityEntries(ch).some((e) =>
          e.tokens.some((t) => d.text.toLowerCase().includes(t.toLowerCase())),
        );
        if (selfMentioned) {
          log(`  KEEP ${ch.name} in "${media.title}" — self-mentioned despite ${owner.source} opening`);
          continue;
        }
        log(`  DELETE desc on ${ch.name} in "${media.title}" (${d.id}): owned by ${owner.source}, self never mentioned`);
        if (APPLY) await prisma.characterDescription.delete({ where: { id: d.id } });
        removed++;
      }
    }
  }
  log(`  misattributedLegacy: ${removed} rows ${APPLY ? "deleted" : "would delete"}`);
}

// ---------------------------------------------------------------------------
// 4. hubCrossSeries — foreign series pages on a shared wiki
// ---------------------------------------------------------------------------
const HUB_CONTAMINATION = [
  { name: "Reincarnated Escort Warrior", evidence: "Heavenly Dragon Escort Agency" },
  { name: "Return of the SSS-Class Ranker", evidence: "King of Violence" },
  { name: "Ye Tian", evidence: "Your Talent is Mine" },
  { name: "Reaper of the Drifting Moon", evidence: "Pyo Wol" },
] as const;

async function cleanHubCrossSeries() {
  log("=== hubCrossSeries: foreign series imported as Karina's Last Days cast ===");
  const media = await prisma.media.findFirst({
    where: { title: "Karina's Last Days" },
    select: { id: true, title: true, wikiHost: true },
  });
  if (!media) { log("  media not found — skip"); return; }

  let removed = 0;
  for (const target of HUB_CONTAMINATION) {
    const ch = await prisma.character.findFirst({
      where: { mediaId: media.id, name: target.name },
      include: { descriptions: true },
    });
    if (!ch) continue;
    const matches = ch.descriptions.some((d) => d.text.includes(target.evidence));
    if (!matches) {
      log(`  SKIP ${ch.name}: description does not contain "${target.evidence}"`);
      continue;
    }
    log(`  DELETE ${ch.name} (${ch.id}) — foreign series evidence "${target.evidence}"`);
    if (APPLY) {
      await prisma.characterDescription.deleteMany({ where: { characterId: ch.id } });
      await prisma.characterStatus.deleteMany({ where: { characterId: ch.id } });
      await prisma.factionMembership.deleteMany({ where: { characterId: ch.id } });
      await prisma.relationship.deleteMany({
        where: { OR: [{ sourceCharacterId: ch.id }, { targetCharacterId: ch.id }] },
      });
      await prisma.characterSourceProvenance.deleteMany({ where: { characterId: ch.id } });
      await prisma.character.delete({ where: { id: ch.id } });
    }
    removed++;
  }
  log(`  hubCrossSeries: ${removed} characters ${APPLY ? "deleted" : "would delete"}`);
}

// ---------------------------------------------------------------------------
// 5. dirtyNames — wiki markup/headers and series-wiki pseudo-characters
// ---------------------------------------------------------------------------
const DIRTY_HEADER_NAMES = new Set([
  "appearance",
  "hair styles",
  "personality",
  "summary",
  "enemies",
  "humans",
  "main characters",
  "monsters",
]);

async function deleteCharacterAndData(id: string) {
  await prisma.characterDescription.deleteMany({ where: { characterId: id } });
  await prisma.characterStatus.deleteMany({ where: { characterId: id } });
  await prisma.factionMembership.deleteMany({ where: { characterId: id } });
  await prisma.relationship.deleteMany({
    where: { OR: [{ sourceCharacterId: id }, { targetCharacterId: id }] },
  });
  await prisma.characterSourceProvenance.deleteMany({ where: { characterId: id } });
  await prisma.character.delete({ where: { id } });
}

async function cleanDirtyCharacterNames() {
  log("=== dirtyNames: markup, headers and series-wiki pseudo-characters ===");
  const rows = await prisma.character.findMany({
    where: {
      OR: [
        { name: { contains: "<big>" } },
        { name: { endsWith: ":" } },
        { name: { endsWith: " Wiki" } },
      ],
    },
    select: { id: true, name: true, mediaId: true, media: { select: { title: true } } },
  });
  let renamed = 0;
  let removed = 0;
  for (const ch of rows) {
    const big = /^<big>(.*?)<\/big>$/i.exec(ch.name);
    if (big) {
      const clean = big[1].trim();
      if (!clean || DIRTY_HEADER_NAMES.has(clean.toLowerCase())) {
        log(`  DELETE header "${ch.name}" in "${ch.media.title}"`);
        if (APPLY) await deleteCharacterAndData(ch.id);
        removed++;
        continue;
      }
      const clash = await prisma.character.findFirst({
        where: { mediaId: ch.mediaId, name: clean, id: { not: ch.id } },
        select: { id: true },
      });
      if (clash) {
        log(`  SKIP rename "${ch.name}" in "${ch.media.title}": "${clean}" already exists`);
        continue;
      }
      log(`  RENAME "${ch.name}" → "${clean}" in "${ch.media.title}"`);
      if (APPLY) await prisma.character.update({ where: { id: ch.id }, data: { name: clean } });
      renamed++;
      continue;
    }
    const lower = ch.name.trim().toLowerCase();
    const isHeader = ch.name.trim().endsWith(":") && DIRTY_HEADER_NAMES.has(lower.replace(/:$/, "").trim());
    if (isHeader || / Wiki$/i.test(ch.name)) {
      log(`  DELETE pseudo-character "${ch.name}" in "${ch.media.title}"`);
      if (APPLY) await deleteCharacterAndData(ch.id);
      removed++;
    }
  }
  log(`  dirtyNames: ${renamed} renamed, ${removed} deleted (${APPLY ? "applied" : "dry-run"})`);
}

// ---------------------------------------------------------------------------
// 6. placeholderDescriptions — wiki placeholders accepted as lore
// ---------------------------------------------------------------------------
async function cleanPlaceholderDescriptions() {
  log("=== placeholderDescriptions: TESTEDIT placeholders ===");
  const rows = await prisma.characterDescription.findMany({
    where: { text: { equals: "TESTEDIT" } },
    select: { id: true, characterId: true },
  });
  for (const row of rows) {
    log(`  DELETE description ${row.id} (character ${row.characterId})`);
    if (APPLY) await prisma.characterDescription.delete({ where: { id: row.id } });
  }
  log(`  placeholderDescriptions: ${rows.length} rows (${APPLY ? "deleted" : "dry-run"})`);
}

// ---------------------------------------------------------------------------
// 7. wrongWikiContamination — TV/cartoon wiki cast copied into unrelated series
// ---------------------------------------------------------------------------
const WRONG_WIKI_CONTAMINATION = [
  { anilistId: 119762, title: "Castle", imageHost: "castletv", emptyForeignNames: ["Dan Tonelli", "Archibald Fosse", "Siobhan O'Doul", "Mike Boyer", "Ron Bigby", "Michael Reed", "Robert Kincaid", "Donald Sparks", "Natalie", "Mary Elizabeth Reed", "Cindy Paralti", "Polkovnik", "Frank Mahoney", "Tina Massey", "Eric Vaughn", "Gordon Burns", "Jack Bronson"] },
  { anilistId: 151865, title: "Astro King: Shoukan Yuusha dakedo Kakyuu Ninteisareta node Maid Harem wo Tsukurimasu!", imageHost: "astroboy", emptyForeignNames: ["Dr. Domoto", "Platinum", "Guravia", "Blackie Young", "Tsukie Saruta", "Dr. Abullah", "Dr. Abra", "Dr. Tozawa"] },
  { anilistId: 128521, title: "Get Schooled", imageHost: "thegoldbergs", emptyForeignNames: ["Irene Solomon"] },
];

async function cleanWrongWikiContamination() {
  log("=== wrongWikiContamination: foreign wiki portraits/roster ===");
  for (const target of WRONG_WIKI_CONTAMINATION) {
    const media = await prisma.media.findUnique({
      where: { anilistId: target.anilistId },
      select: { id: true, title: true, wikiHost: true },
    });
    if (!media) { log(`  media not found: ${target.anilistId} — skip`); continue; }
    const rows = await prisma.character.findMany({
      where: { mediaId: media.id },
      select: {
        id: true, name: true, aliases: true, imageUrl: true,
        _count: { select: { descriptions: true, statuses: true, factionMemberships: true, sourceRelations: true, targetRelations: true, sourceProvenance: true } },
      },
    });
    const emptyForeign = new Set(target.emptyForeignNames.map((name) => name.toLowerCase()));
    const bad = rows.filter((c) => isEmptyWrongWikiHusk(c, target.imageHost, emptyForeign));
    if (APPLY && bad.length > 0) {
      const ids = bad.map((c) => c.id);
      const backup = {
        media,
        characters: await prisma.character.findMany({ where: { id: { in: ids } } }),
        descriptions: await prisma.characterDescription.findMany({ where: { characterId: { in: ids } } }),
        statuses: await prisma.characterStatus.findMany({ where: { characterId: { in: ids } } }),
        memberships: await prisma.factionMembership.findMany({ where: { characterId: { in: ids } } }),
        relations: await prisma.relationship.findMany({ where: { OR: [{ sourceCharacterId: { in: ids } }, { targetCharacterId: { in: ids } }] } }),
        provenance: await prisma.characterSourceProvenance.findMany({ where: { characterId: { in: ids } } }),
      };
      const backupPath = path.join("/tmp/opencode", `wrong-wiki-backup-${target.anilistId}-${Date.now()}.json`);
      fs.mkdirSync(path.dirname(backupPath), { recursive: true });
      fs.writeFileSync(backupPath, JSON.stringify(backup, null, 2));
      log(`  Backup: ${backupPath}`);
    }
    for (const ch of bad) {
      log(`  DELETE ${ch.name} from "${media.title}" (${ch.id})`);
      if (APPLY) {
        await prisma.$transaction(async (tx) => {
          await tx.characterDescription.deleteMany({ where: { characterId: ch.id } });
          await tx.characterStatus.deleteMany({ where: { characterId: ch.id } });
          await tx.factionMembership.deleteMany({ where: { characterId: ch.id } });
          await tx.relationship.deleteMany({ where: { OR: [{ sourceCharacterId: ch.id }, { targetCharacterId: ch.id }] } });
          await tx.characterSourceProvenance.deleteMany({ where: { characterId: ch.id } });
          await tx.character.delete({ where: { id: ch.id } });
        });
      }
    }
    if (APPLY) {
      await prisma.media.updateMany({
        where: { id: media.id, wikiHost: media.wikiHost },
        data: { wikiHost: null },
      });
    }
    log(`  ${media.title}: ${bad.length}/${rows.length} characters ${APPLY ? "deleted" : "would delete"}`);
  }
}

async function main() {
  log(`Mode: ${APPLY ? "APPLY (writes to DB)" : "DRY RUN (read-only)"}`);
  if (!ONLY || ONLY === "misattributedNew") await cleanMisattributedNew();
  if (!ONLY || ONLY === "phantom") await cleanWebtoonPhantomRoster();
  if (!ONLY || ONLY === "legacy") await cleanMisattributedLegacy();
  if (!ONLY || ONLY === "hub") await cleanHubCrossSeries();
  if (!ONLY || ONLY === "dirty") await cleanDirtyCharacterNames();
  if (!ONLY || ONLY === "placeholders") await cleanPlaceholderDescriptions();
  if (!ONLY || ONLY === "wrongwiki") await cleanWrongWikiContamination();
  log("Done.");
  await prisma.$disconnect();
}

main().catch((e) => { console.error(e); process.exit(1); });
