/**
 * Special courses, such as ACM practice, belong to no batch. They are placed by
 * hand from the Courses page and never sent to the solver (CRS-09). In Course
 * Assignments and in the routine they carry this batch name. Mirrors
 * `SPECIAL_BATCH` in `engine/render.py`.
 */
export const SPECIAL_BATCH = "Special";

export const isSpecialBatch = (batch: string | null | undefined): boolean =>
  (batch ?? "").trim().toLowerCase() === SPECIAL_BATCH.toLowerCase();

/** "62-A", or "Special" for a course without a batch. */
export const groupLabel = (row: { batch: string; section: string }): string =>
  isSpecialBatch(row.batch) ? SPECIAL_BATCH : `${row.batch}-${row.section}`;
