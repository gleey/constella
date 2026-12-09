/** A departure before the verified debut is contradictory and cannot be published. */
export function lastAppearanceAfterDebut(
  introducedAtChapter: number,
  lastAppearanceChapter: number | null,
): number | null {
  return lastAppearanceChapter !== null && lastAppearanceChapter >= introducedAtChapter
    ? lastAppearanceChapter
    : null;
}
