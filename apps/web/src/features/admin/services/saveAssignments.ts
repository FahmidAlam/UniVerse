import {
  saveDistributionBoardSnapshot,
  type DistributionBoardSnapshot,
  type SaveDistributionBoardInput,
} from "@/features/admin/services/courseAssignmentsService";
import { fetchFaculty, syncToBeAppointed } from "@/features/admin/services/facultyService";
import { fetchRoutines, teacherCodesOf } from "@/features/routine/services/routineService";

/**
 * Saves Course Assignments and keeps Faculty in step for the teachers still to be
 * appointed: N1, N2 … get a record before the save, and lose it once neither the
 * assignments nor the published routine names them (FAC-11).
 */
export async function saveAssignments(
  input: SaveDistributionBoardInput,
  isDevPreview: boolean,
): Promise<DistributionBoardSnapshot> {
  const [faculty, routine] = await Promise.all([
    fetchFaculty(isDevPreview),
    fetchRoutines(isDevPreview),
  ]);
  const used = new Set([
    ...input.rows.flatMap((r) => r.teacherAcronyms),
    ...routine.flatMap(teacherCodesOf),
  ]);
  await syncToBeAppointed(
    new Set([...used, ...faculty.map((f) => f.acronym)]),
    faculty,
    isDevPreview,
  );
  const saved = await saveDistributionBoardSnapshot(input, isDevPreview);
  // A leftover number is harmless and goes with the next save, so this never undoes the save.
  await syncToBeAppointed(
    used,
    await fetchFaculty(isDevPreview).catch(() => []),
    isDevPreview,
  ).catch(() => undefined);
  return saved;
}
