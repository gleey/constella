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
