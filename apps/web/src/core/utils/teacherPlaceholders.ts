/**
 * Teachers still to be appointed (FAC-11). The committee writes them as N1, N2 …
 * Each number is one separate person. Mirrors `is_to_be_appointed` in the engine.
 */
const TO_BE_APPOINTED = /^N\d{1,2}$/;

export const TO_BE_APPOINTED_LABEL = "To be appointed";

export const isToBeAppointed = (acronym: string | null | undefined): boolean =>
  TO_BE_APPOINTED.test((acronym ?? "").trim().toUpperCase());

/** The next free number after every code already in use. */
export function nextPlaceholder(codes: Iterable<string>): string {
  let highest = 0;
  for (const code of codes) {
    if (isToBeAppointed(code)) highest = Math.max(highest, Number(code.trim().slice(1)));
  }
  return `N${highest + 1}`;
}
