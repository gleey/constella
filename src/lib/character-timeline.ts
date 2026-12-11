/** A departure before the verified debut is contradictory and cannot be published. */
export function lastAppearanceAfterDebut(
  introducedAtChapter: number,
  lastAppearanceChapter: number | null,
): number | null {
  return lastAppearanceChapter !== null && lastAppearanceChapter >= introducedAtChapter
    ? lastAppearanceChapter
    : null;
}

/**
 * Keep a chapter inside 1..totalChapters. Wiki-sourced numbers can exceed the
 * catalog's last chapter (different numbering, stale AniList total); such a
 * debut is unreachable by the slider, so clamp it to the final chapter.
 */
export function clampChapter(chapter: number, totalChapters: number): number {
  const total = Number.isInteger(totalChapters) && totalChapters >= 1 ? totalChapters : 1;
  const value = Number.isFinite(chapter) ? Math.trunc(chapter) : 1;
  return Math.min(total, Math.max(1, value));
}
