# Lore cleanup log (hardening plan, 2026-12-13)

## B1 — Misattributed descriptions moved to the correct character (27 rows)

Judged per full text. Provenance (`legacy|fandom/description`) copied to the
target when missing; the owner's dangling description-provenance row deleted.
Backup: `/tmp/opencode/b1-backup.json`. Nothing deleted.

| From (wrong owner) | To (correct) | Rows |
|---|---|---|
| Si-Hyeon Kim (Tutorial Tower) | Mi-Ryeong | 4 |
| Jecheon Daeseong (Omniscient Reader) | Yoo Sangah | 5 |
| Yeong-U Sin (Overgeared) | Khan | 5 |
| Jihan (World After the Fall) | Jae-Hwan | 4 |
| Yoo-Sung Shin (Omniscient Reader) | Su-Yeong Han | 6 |
| Episode 1: Cherry Blossom (5cm/s) | Takaki Tōno | 3 |

Flagged but KEPT (prose about the owner, accurate): Han Seoyul, Gilbert Green,
Elaine Lo Po Bia, Sylvia Evanail, Daehoon Shin, Hwang Munyak. These 6 rows
remain the audit's `misattributedLegacy=6` floor — expected, do not "fix".

Not misattributions (same person via alias, plan list corrected):
`753♡`=Nagomi, `Hyung-Suk Park`=Daniel Park, `Soo-Jung Choi`=Crystal Choi.

## B2 — Aliases added (rows kept separate)

- `Ju-Gyeong Kim` += `Jookyung Kim` (Eleceed; text uses the Jookyung spelling)
- `Dr. Aris' Guards` += `The Guards` (Noblesse)

## B3 — Duplicate characters merged (25 chars, backup `/tmp/opencode/merge-backup-b3.json`)

Token-set groups (18) + manual pairs (6: Tae-Ha Beom, Mayuri Hanyuu/Hanyu,
Kayden Break/Kayden, Braham Eshwald/Braham, Arie Hon Zahard/Arie Hon,
Cale Henituse/Cale Henituse-Kim Rok Soo) + 1 sync-created husk
(`Lee Ho Jae` in The Tutorial Is Too Tough!). Keeper prefers a clean display
name (no quotes/trailing colon/slash/zero-width), then lore score; dropped
names become aliases.

NOT merged: `Anak Zahard (Original)` is the original Anak (a different person
from the current Anak Zahard); `Amon`/`Amon (Amon)` (Devilman, token<2,
unverified); `Attack Titan (Attack on Avengers)` vs
`Titan (Attack on Avengers)` (reviewed distinct); Requiem Richard/Edward
(allowlisted, proven different people); Date-a-bullet♔/♛; 9' clones; Fanmade.

## B4 — Placeholder names renamed (no schema change, no `needsReview` column)

5 lore-free rows renamed `Character N (needs review)` (numbered per media):
Eleceed `???`→1, `Unknown`→2; Invitation of the Mystic Messenger `Unknown`→1;
Mob Psycho 100 `???`→1; Dorohedoro `?`→1.

## Coverage plan rev.1 decisions (2026-12-14)

Executed against live DB (locks=0, audit before/after diff exit 0). Backup:
`/tmp/opencode/plan-cleanup-backup.json`.

- **Item 1 — meta-page names banned at ingest.** `isMetaPageName` in
  `src/lib/name-resolution.ts` (exact wiki navigation titles + the
  `Character N (needs review)` remnant pattern), applied with
  `isPlaceholderName` at the single roster choke point in
  `background-sync.ts` (all sources: AniList, Fandom category, alt roster).
  The 6 pre-existing meta rows (Blue Period, So I'm a Spider So What?,
  ACT-AGE, Daytime Shooting Star, Last on Earth ×2 `Character List`) and
  the 5 `Character N (needs review)` rows from B4 were deleted after
  per-row verification: descriptions/statuses/relations/factions all 0.
  Roster/image provenance on those junk rows died with them (cascade),
  it is not lore. 12 rows deleted in total (incl. Chuck Culkin below);
  `duplicateTokenSetGroups` 3 → 0, `withLore` unchanged 150.
- **Item 2 — duplicate decisions.** `Amon`/`Amon (Amon)` (Devilman):
  allowlisted, unverified single-token — per B3 rule, 1-token names merge
  only when identical; both rows kept, zero lore on both.
  `Attack Titan (Attack on Avengers)` vs `Titan (Attack on Avengers)`:
  allowlisted as reviewed-distinct (B3 verdict stands).
  `"Chuck Culkin"` (Billy Bat, quoted): merged — keeper `Chuck Culkin`
  already carried the quoted form as an alias; the zero-lore quoted row
  was deleted. The 5 `needs review` placeholders: deleted (zero lore),
  ingest filter now blocks their return.
- **Item 4 — catalog cadence decided.** `CATALOG_SYNC_INTERVAL_HOURS`
  (commit `2d43701`): 24h in `.env`. One run sweeps all series
  sequentially and holds the catalog advisory lock; upstream caches are
  6–12h, so the old 6h cadence mostly rewrote unchanged rows inside the
  web process. Single-cycle guarantee unchanged (`isRunning` guard +
  advisory lock). Lore cadence stays 168h opt-in.

- **Item 6 — purge keep-lore proven on real data.** Controlled probe on
  Log-in Murim (AniList 120385): two synthetic characters created, one with
  a description, one bare. One catalog cycle for that media logged
  `[PURGE-KEEP-LORE] Log-in Murim: 1 karakter ber-lore dipertahankan: ZZZ
  Purge Probe Lore` and purged only the bare probe. DB verify: lore probe
  kept with desc=1, bare probe gone. Probes deleted after verification.
- **Items 3+5+7 — first coverage batch and per-batch report.** Batch:
  `enrich-all --only-missing-lore --max-llm-calls=100` (attempts/call 1.00,
  `SKIP-FUZZY` 0). Numbers from audit snapshots, never from `ok=`:

  | Snapshot (UTC) | withLore | withDesc | withoutDesc | misNew | dupTokenSet | placeholders |
  |---|---|---|---|---|---|---|
  | post-batch250 2026-12-13T01:25Z | 150 | 2143 | 52210 | n/a (pre-split) | n/a | n/a |
  | pre-batch1 (post-cleanup) 16:30Z | 150 | 2139 | 57031 | 0 | 0 | 0 |
  | post-batch1 17:07Z | 160 | 2227 | 56943 | 0 | 0 | 0 |
  | post-batch2 20:05Z | 198 | 2675 | 56495 | 0 | 0 | 0 |
  | post-batch3 23:08Z | 232 | 3171 | 55999 | 0 | 0 | 0 |
  | post-batch4 2026-12-14T02:15Z | 268 | 3652 | 55518 | 0 | 0 | 0 |

  Batch2: `--only-missing-lore --max-llm-calls=500 --max-llm-attempts=650`
  (500/500 calls, attempts/call 1.01, `SKIP-FUZZY` 0, ~2h38m wall).
  Delta: withLore +38 media (0 lost), withDesc +448 chars, descNoProv 0.
  First post-batch audit FAILED the diff gate: the AniList upsert in
  `enrich-all.ts` matched names exactly, so AniList names with stray
  whitespace ("Bang ", "Noritoshi  Kamo") created 4 duplicate rows
  (`duplicateTokenSetGroups` 0→4, trailing/double-space names 0→4). All 4
  were zero-lore with an identical clean twin (same aliases) — deleted
  after backup (`/tmp/opencode/batch2-dup-backup.json`). Root cause fixed:
  `normalizeName` applied before lookup/create in `enrich-all.ts` (both
  create paths) and `auto-sync.ts`. Re-audit diff vs pre-batch2 exits 0;
  a second idle audit is identical. Wave 1 remaining after batch2:
  ~99 dedicated-wiki zero-lore media ≈ 1,300 calls ≈ 7 h at batch2 rate.

  Batch3: same command (500/500 calls, attempts/call 1.00, `SKIP-FUZZY` 0).
  Delta: withLore +34 media (0 lost), withDesc +496 chars, descNoProv 0.
  Diff gate caught one more upsert duplicate: AniList "Aoi Akane" vs
  existing "Akane Aoi" (Toilet-Bound Hanako-kun, token reorder, both
  zero-lore; keeper carried the dropped name as alias). Row deleted after
  backup (`/tmp/opencode/batch3-dup-backup.json`); upsert now falls back
  to the exact-tier resolver before creating a row. Re-audit diff exit 0,
  second idle audit identical. Wave 1 remaining after batch3: ~65
  dedicated-wiki zero-lore media ≈ 950 calls ≈ 2 batches ≈ 5 h.

  Batch4: same command (500/500 calls, attempts/call 1.00, `SKIP-FUZZY` 0).
  Delta: withLore +36 media (0 lost), withDesc +481 chars, descNoProv 0.
  Diff gate passed on the first post-batch audit (no duplicate-name or
  whitespace regressions); second idle audit identical. Wave 1 remaining
  after batch4 (probe): 73 dedicated-wiki zero-lore media (67 MANGA +
  6 MANHWA), 4,961 chars ≈ 2 batches ≈ 5–6 h at batch4 rate.

  Batch1 delta: withLore +10 media (0 lost), withDesc +88 chars,
  descNoProv still 0, diff exit 0. Two consecutive idle audits after the
  batch are identical (diff reports no metric change, `dirtySnapshot=false`,
  advisoryLocks=0) — Item 5 done.
- **Item 8 — backlog waves** (zero-lore media, post-batch1 probe; total
  chars without desc 56,943). Basis: batch1 = 100 calls/36 min wall incl.
  one-time subdomain resolution (cached afterwards), AUTO ~15 chars/media;
  ~88 new desc chars per 100 calls.
  - Wave 1 — dedicated wiki, zero lore: 137 media (116 MANGA + 21 MANHWA),
    11,368 chars. Top impact: Kingdom (518, kingdom.fandom.com),
    One-Punch Man (508), My Hero Academia (480), Slime (442), Detective
    Conan (407), The Divine Twilight's Return (361), Haikyu!! (313), Gin
    Tama (300). ~2,055 calls ≈ 21 batch-100 ≈ 9–13 h wall.
  - Wave 1b — chars still blank inside media that already have some lore:
    6,825 chars. Same wiki sources, cheaper per media.
  - Wave 2 — hub wiki, zero lore: 19 media, 113 chars ≈ 1–2 h.
  - Wave 3 — no wiki, zero lore: 1,856 media, 38,637 chars (68% of the
    gap). Blocked on source strategy (AniList-desc synthesis only today);
    the 300-cap no-wiki casts (Baki ×2, Devilman, Yu-Gi-Oh!) sit here
    despite their size. No time estimate until a source decision.
  Realistic ceiling with current sources: waves 1+1b+2 ≈ 18,318 chars (32%).
- **Item 10 — final verification.** Full tests 47/47, `tsc --noEmit` clean,
  double idle audit identical (above). Spot-check of batch1 output vs
  source pages (The Warrior Returns): Min-Su Kim phases match
  hero-has-returned.fandom.com facts (parents' deaths, Sword Warrior →
  Demon Lord, 13,000-official raid, Durankal prosthetics after Ivan
  Pushkin, erased original timeline with Seonhwa Yu); Jeong-Su Park and
  Ga-Ram Lee phases describe their own arcs. No foreign-owner lore found.

## Final decisions (do not reopen)

- The 6 `misattributedLegacy` rows listed under B1 are verified-prose
  false positives and remain the audit floor — do not "fix" them.
- Requiem `Richard`/`Edward` are proven different people and stay in
  `DUPLICATE_ALLOWLIST`; never merge them.
- Name variants resolved via alias, not deletion, remain as recorded in
  B2/B3 (e.g. `Jookyung Kim`, `The Guards`, the 6 manual pairs) — lore
  rows are never deleted to settle a name variant.

## Deviations from the plan text

- `duplicateKey` keeps parenthetical content as tokens. Dropping it (first
  attempt) conflated 363 legit adaptation groups (`Sejun Park (Web Novel)` vs
  `(Manhwa)`, `Dolph (Hippo)` vs `(Lion)`); the audit's misattribution check
  strips parentheticals separately instead.
- C2 (kill PID 163072) rejected: verified 9router, not a constella orphan.
- Plan numbers (14/49 dup groups, 4 placeholders, 8 misattributions) did not
  match the live DB; all verdicts above are from per-row probes, not the plan.
- Catalog sync was still running during B1–B4 (`dirtySnapshot`); one husk it
  created mid-run was merged in a second B3 pass. Re-check duplicates at idle.
