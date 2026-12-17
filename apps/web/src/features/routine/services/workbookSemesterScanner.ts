const SEMESTER_LABEL_RE =
  /(?<![A-Za-z])(Spring|Summer|Fall|Autumn|Winter)[\s_-]*(20\d{2}|\d{2})(?![0-9A-Za-z])/i;

function normalizeSeasonYear(season: string, yearRaw: string): string {
  const cleanSeason =
    season.charAt(0).toUpperCase() + season.slice(1).toLowerCase();
  const fullYear = yearRaw.length === 2 ? `20${yearRaw}` : yearRaw;
  return `${cleanSeason}-${fullYear}`;
}

export function extractSemesterFromText(text: string | null | undefined): string | null {
  if (!text) return null;
  const match = SEMESTER_LABEL_RE.exec(text);
  if (!match?.[1] || !match[2]) return null;
  return normalizeSeasonYear(match[1], match[2]);
}
