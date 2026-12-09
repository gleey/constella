const NUMBERING_LABELS: Record<string, string> = {
  anilist: "AniList",
  official_en: "Official English",
  raw_kr: "Raw Korean",
  raw_jp: "Raw Japanese",
  scanlation: "Scanlation",
};

export function formatNumberingSource(source: string): string {
  return NUMBERING_LABELS[source] ?? source.replaceAll("_", " ");
}
