import type { CatalogCourseRecord } from "@/features/admin/services/coursesService";
import {
  boardRowsToOfferingRows,
  type DistributionBoardSnapshot,
} from "@/features/admin/services/courseAssignmentsService";
import type { TimetableSettingsRecord } from "@/features/admin/services/settingsService";
import {
  buildCourseDistributionXlsx,
  type CourseDistributionOfferingRow,
} from "@/features/routine/services/distributionXlsxBuilder";

/** The saved Course Assignments as distribution rows. */
export function savedMatrixOfferings(
  board: DistributionBoardSnapshot | null | undefined,
  settings: Partial<TimetableSettingsRecord> | null | undefined,
  catalogCourses: readonly CatalogCourseRecord[],
): CourseDistributionOfferingRow[] {
  return boardRowsToOfferingRows(
    board?.rows ?? [],
    catalogCourses,
    settings?.classes_per_week,
  );
}

export function savedMatrixLabel(
  board: DistributionBoardSnapshot | null | undefined,
  settings: Partial<TimetableSettingsRecord> | null | undefined,
): string {
  return board?.sourceName || settings?.semester_label || "Course Assignments";
}

/** The distribution workbook the engine reads, built from in-app rows. */
export function distributionWorkbook(
  rows: CourseDistributionOfferingRow[],
  label: string,
): { file: File; bytes: Uint8Array } | null {
  if (rows.length === 0) return null;
  const bytes = buildCourseDistributionXlsx(rows, { termLabel: label });
  const safeTerm = label.trim().replace(/[^A-Za-z0-9_-]+/g, "_") || "Matrix";
  const file = new File(
    [new Uint8Array(bytes)],
    `Course_Distribution_${safeTerm}.xlsx`,
    { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
  );
  return { file, bytes };
}

/** Which distribution a Ready check belongs to, so one file's answer is never shown for another. */
export const readyCheckSource = (mode: "sheet" | "upload", file: File): string =>
  `${mode}:${file.name}:${file.size}`;

/** Shared by the Generate tab and the dashboard, so both show the same answer. */
export const readyCheckKey = (source: string, key: string) =>
  ["routine-ready-check", source, key] as const;
