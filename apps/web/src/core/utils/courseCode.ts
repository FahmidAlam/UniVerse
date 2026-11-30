const COURSE_CODE_HYPHEN_RE =
  /\b([A-Z]{2,5})\s*-\s*(\d{3,4}[A-Z]?)\b/g;
const COURSE_CODE_SPACE_RE =
  /\b([A-Z]{2,5})\s+(\d{3,4}[A-Z]?)\b/g;

export function normalizeCourseCode(raw: unknown): string {
  const code = String(raw ?? "").trim().toUpperCase();
  return code
    .replace(COURSE_CODE_HYPHEN_RE, "$1-$2")
    .replace(COURSE_CODE_SPACE_RE, "$1-$2");
}
