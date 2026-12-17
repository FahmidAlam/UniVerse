import { useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchCatalogCourses } from "@/features/admin/services/coursesService";
import { fetchDistributionBoardSnapshot } from "@/features/admin/services/courseAssignmentsService";
import { fetchBaselineConfigAndBuild } from "@/features/routine/services/buildEngineConfig";
import {
  distributionWorkbook,
  readyCheckKey,
  readyCheckSource,
  savedMatrixLabel,
  savedMatrixOfferings,
} from "@/features/routine/services/savedDistribution";
import {
  checkReadiness,
  fingerprintInput,
} from "@/features/routine/services/timetableEngineService";
import { useRoutineOperationsStore } from "@/features/routine/store/routineOperationsStore";
import type { ReadinessCapacity, ReadinessReport } from "@/features/routine/types";

export interface RoomRing {
  kind: string;
  label: string;
  /** Class slots a week the CSE batches need. */
  needed: number;
  /** Open slots left for them. */
  available: number;
  /** Negative when there are more classes than slots. */
  spare: number;
  /** Null when nothing is open. */
  percent: number | null;
  /** Null when the engine is too old to say. */
  split: { bi: number; tri: number } | null;
  /** Slots of these rooms that other departments take. */
  others: number;
  rooms: ReadinessCapacity["rooms"];
}

export interface RoomCapacity {
  source: string;
  savedAt: string | null;
  rings: RoomRing[];
  /** Classes for other departments that use none of our rooms. */
  otherDepartmentClasses: number;
}

/** CSE batches against the slots open to them. Other departments' slots count as taken. */
export function toRoomRing(row: ReadinessCapacity): RoomRing {
  const others = row.by_calendar?.other ?? 0;
  const needed = row.needed - others;
  const available = Math.max(0, row.available - others);
  const spare = row.available - row.needed;
  const exact = available > 0 ? Math.round((needed / available) * 100) : null;
  return {
    kind: row.kind,
    label: row.label,
    needed,
    available,
    spare,
    // Rounding never turns "6 spare" into 100%, or "1 over" into 100%.
    percent:
      exact === null
        ? null
        : spare > 0
          ? Math.min(exact, 99)
          : spare < 0
            ? Math.max(exact, 101)
            : exact,
    split: row.by_calendar ? { bi: row.by_calendar.bi, tri: row.by_calendar.tri } : null,
    others,
    rooms: row.rooms,
  };
}

const sample = (
  kind: string,
  label: string,
  bi: number,
  tri: number,
  rooms: Array<[string, number]>,
): ReadinessCapacity => {
  const available = rooms.reduce((n, [, slots]) => n + slots, 0);
  return {
    kind,
    label,
    needed: bi + tri,
    available,
    spare: available - bi - tri,
    by_calendar: { bi, tri, other: 0 },
    rooms: rooms.map(([name, slots]) => ({ name, slots })),
    may_use_labs: 0,
  };
};

/** Illustrative numbers for the preview workspace, which has no saved distribution. */
export const PREVIEW_ROOM_CAPACITY: RoomCapacity = {
  source: "Sample distribution",
  savedAt: null,
  rings: [
    sample("theory", "Theory classes", 402, 58, [
      ...[302, 303, 304, 305, 306, 401, 402, 403].map((n): [string, number] => [`RAB-${n}`, 48]),
      ["RKB-201", 48],
      ["RKB-202", 48],
    ]),
    sample("cse_lab", "Computer labs", 170, 31, [
      ...[1, 2, 3, 4, 5].map((n): [string, number] => [`ACL-${n}`, 48]),
    ]),
    sample("ecl_lab", "Electronics lab", 30, 4, [["ECL-1", 48]]),
    sample("physics_lab", "Physics lab", 12, 0, [["PHY-1", 41]]),
  ].map(toRoomRing),
  otherDepartmentClasses: 15,
};

export interface RoomCapacityState {
  status: "loading" | "ready" | "no-distribution" | "not-counted" | "waiting" | "error";
  capacity: RoomCapacity | null;
  isUpdating: boolean;
  error: string | null;
  retry: () => void;
}

/**
 * Room capacity for the saved distribution, taken from the engine's own Ready check.
 * It shares that check's cache with the Generate tab, so the two can never disagree.
 */
export function useRoomCapacity(isDevPreview: boolean): RoomCapacityState {
  const client = useQueryClient();
  const phase = useRoutineOperationsStore((s) => s.solverPhase);
  // The engine is small: a running routine keeps all of it.
  const isSolving = phase === "submitting" || phase === "polling";

  const board = useQuery({
    queryKey: ["admin-distribution-board", isDevPreview],
    queryFn: () => fetchDistributionBoardSnapshot(isDevPreview),
    retry: false,
  });
  const hasBoard = (board.data?.rows.length ?? 0) > 0;
  const baseline = useQuery({
    queryKey: ["admin-engine-baseline-config", isDevPreview],
    queryFn: () => fetchBaselineConfigAndBuild(isDevPreview),
    enabled: hasBoard,
    retry: false,
  });
  const catalog = useQuery({
    queryKey: ["admin-catalog-courses", isDevPreview],
    queryFn: () => fetchCatalogCourses(isDevPreview),
    enabled: hasBoard,
    retry: false,
  });
  // The Generate tab also goes on without the course catalog when it cannot be read.
  const inputsReady = hasBoard && Boolean(baseline.data) && !catalog.isLoading;

  const check = useQuery({
    queryKey: [
      "room-capacity",
      isDevPreview,
      board.dataUpdatedAt,
      baseline.dataUpdatedAt,
      catalog.dataUpdatedAt,
    ],
    enabled: inputsReady && !isSolving,
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
    placeholderData: (previous: ReadinessReport | null | undefined) => previous,
    queryFn: async (): Promise<ReadinessReport | null> => {
      const { configJson, settings } = baseline.data!;
      const workbook = distributionWorkbook(
        savedMatrixOfferings(board.data, settings, catalog.data?.courses ?? []),
        savedMatrixLabel(board.data, settings),
      );
      if (!workbook) return null;
      const source = readyCheckSource("sheet", workbook.file);
      const key =
        (await fingerprintInput(configJson, workbook.bytes)) ?? `${source}:${configJson}`;
      return client.fetchQuery({
        queryKey: readyCheckKey(source, key),
        queryFn: ({ signal }) => checkReadiness({ file: workbook.file, configJson, signal }),
        staleTime: Number.POSITIVE_INFINITY,
        retry: false,
      });
    },
  });

  const failed = [board, baseline, check].find((q) => q.isError && !q.isFetching);
  const base = {
    isUpdating: check.isPlaceholderData || (check.isFetching && Boolean(check.data)),
    error: null,
    retry: () => void (failed ?? check).refetch(),
  };
  if (failed) {
    return {
      ...base,
      status: "error",
      capacity: null,
      error:
        failed.error instanceof Error
          ? failed.error.message
          : "The slots could not be counted.",
    };
  }
  if (board.isSuccess && !hasBoard) {
    return isDevPreview
      ? { ...base, status: "ready", capacity: PREVIEW_ROOM_CAPACITY }
      : { ...base, status: "no-distribution", capacity: null };
  }
  const report = check.data;
  if (report && report.capacity.length > 0) {
    return {
      ...base,
      status: "ready",
      capacity: {
        source: savedMatrixLabel(board.data, baseline.data?.settings),
        savedAt: board.data?.updatedAt ?? null,
        // The rings are about CSE batches, so other departments' own rooms get none.
        rings: report.capacity
          .filter((row) => row.kind !== "other_departments")
          .map(toRoomRing),
        otherDepartmentClasses: report.totals.other_department_classes ?? 0,
      },
    };
  }
  if (report !== undefined) return { ...base, status: "not-counted", capacity: null };
  return { ...base, status: isSolving ? "waiting" : "loading", capacity: null };
}
