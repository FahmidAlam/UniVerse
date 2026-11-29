import { parseCourseDistributionXlsxRows } from "@/features/routine/services/workbookFacultyScanner";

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

/**
 * Scan the top 6 rows of the Course Distribution worksheet for a semester/session
 * title (e.g. "Spring 2026", "Fall-2026"), falling back to the filename.
 */
export async function detectSemesterLabelFromXlsxBytes(
  bytes: Uint8Array,
  filename?: string | null,
): Promise<string | null> {
  try {
    const rows = await parseCourseDistributionXlsxRows(bytes);
    if (rows) {
      const topRowNums = Array.from(rows.keys())
        .filter((r) => r >= 1 && r <= 6)
        .sort((a, b) => a - b);

      for (const rowNum of topRowNums) {
        const cells = rows.get(rowNum);
        if (!cells) continue;
        for (const value of cells.values()) {
          const found = extractSemesterFromText(value);
          if (found) return found;
        }
      }
    }
  } catch {
    // Fall through to filename detection on malformed/unreadable OOXML
  }

  return extractSemesterFromText(filename);
}
