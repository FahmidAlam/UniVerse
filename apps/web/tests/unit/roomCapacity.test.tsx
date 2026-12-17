import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RoomCapacityCard, RoomCapacityView } from "@/features/admin/components/RoomCapacityCard";
import * as assignments from "@/features/admin/services/courseAssignmentsService";
import {
  PREVIEW_ROOM_CAPACITY,
  toRoomRing,
  type RoomCapacityState,
} from "@/features/admin/services/roomCapacity";
import * as engine from "@/features/routine/services/timetableEngineService";
import { useRoutineOperationsStore } from "@/features/routine/store/routineOperationsStore";
import type { ReadinessCapacity, ReadinessReport } from "@/features/routine/types";

const row = (patch: Partial<ReadinessCapacity> = {}): ReadinessCapacity => ({
  kind: "theory",
  label: "Theory classes",
  needed: 602,
  available: 608,
  spare: 6,
  by_calendar: { bi: 546, tri: 56, other: 0 },
  rooms: [{ name: "RAB-301", slots: 48 }],
  may_use_labs: 0,
  ...patch,
});
const board: assignments.DistributionBoardSnapshot = {
  id: "b",
  sourceName: "Test Distribution",
  sourceHash: null,
  sheetName: null,
  rowCount: 1,
  rows: [
    {
      id: "r1",
      courseCode: "CSE-1111",
      courseTitle: "Programming",
      batch: "66",
      section: "A",
      teacherAcronyms: ["ABC"],
      teacherRaw: "ABC",
      credit: 3,
      classesPerWeek: 2,
      conductingDept: "CSE",
    } as unknown as assignments.DistributionBoardRow,
  ],
  resolvedAt: null,
  updatedAt: "2026-12-10T08:00:00Z",
};
const report = (capacity: ReadinessCapacity[]): ReadinessReport => ({
  ready: true,
  blockers: [],
  warnings: [],
  notes: [],
  capacity,
  totals: { courses: 1, classes: 2, teachers: 1, other_department_classes: 15 },
});
const show = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <RoomCapacityCard isDevPreview />
      </MemoryRouter>
    </QueryClientProvider>,
  );
const view = (state: Partial<RoomCapacityState>) =>
  render(
    <MemoryRouter>
      <RoomCapacityView
        state={{
          status: "loading",
          capacity: null,
          isUpdating: false,
          error: null,
          retry: vi.fn(),
          ...state,
        }}
      />
    </MemoryRouter>,
  );

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useRoutineOperationsStore.setState({ solverPhase: "idle" });
});

describe("Room capacity rings", () => {
  it("never rounds a nearly full or slightly over room type to 100%", () => {
    expect(toRoomRing(row()).percent).toBe(99);
    expect(toRoomRing(row({ needed: 607, spare: 1 })).percent).toBe(99);
    expect(toRoomRing(row({ needed: 609, spare: -1 })).percent).toBe(101);
    expect(toRoomRing(row({ needed: 608, spare: 0 })).percent).toBe(100);
    expect(toRoomRing(row({ needed: 4, available: 0, spare: -4 })).percent).toBeNull();
  });

  it("counts CSE batches in the ring and other departments as slots already taken", () => {
    const ring = toRoomRing(
      row({ needed: 40, available: 48, spare: 8, by_calendar: { bi: 30, tri: 4, other: 6 } }),
    );
    expect([ring.needed, ring.available, ring.spare, ring.others]).toEqual([34, 42, 8, 6]);
  });

  it("shows the engine's numbers for the saved distribution and splits a ring on click", async () => {
    vi.spyOn(assignments, "fetchDistributionBoardSnapshot").mockResolvedValue(board);
    const check = vi.spyOn(engine, "checkReadiness").mockResolvedValue(
      report([
        row(),
        row({
          kind: "cse_lab",
          label: "Computer labs",
          needed: 302,
          available: 288,
          spare: -14,
          by_calendar: { bi: 250, tri: 52, other: 0 },
        }),
      ]),
    );
    show();
    const theory = await screen.findByTestId("room-ring-theory");
    expect(check).toHaveBeenCalledTimes(1);
    expect(theory.textContent).toBe("99%Theory classes602 of 6086 spare");
    const labs = screen.getByTestId("room-ring-cse_lab");
    expect(labs.dataset.over).toBe("true");
    expect(labs.textContent).toContain("14 over");
    expect(labs.querySelector("circle:nth-of-type(2)")!.getAttribute("stroke")).toBe(
      "var(--sem-conflict-bar)",
    );

    fireEvent.click(theory);
    expect(theory.getAttribute("aria-expanded")).toBe("true");
    const detail = screen.getByTestId("room-capacity-detail").textContent;
    expect(detail).toContain("Bi-semester 546 (91%)");
    expect(detail).toContain("Tri-semester 56 (9%)");
    expect(theory.querySelectorAll("circle")).toHaveLength(3);
    const card = screen.getByTestId("room-capacity-card").textContent;
    expect(card).toContain("Test Distribution, saved 10 Dec 2026");
    expect(card).toContain("Not included: 15 classes a week for other departments");
  });

  it("does not disturb the engine while it is making a routine", async () => {
    useRoutineOperationsStore.setState({ solverPhase: "polling" });
    vi.spyOn(assignments, "fetchDistributionBoardSnapshot").mockResolvedValue(board);
    const check = vi.spyOn(engine, "checkReadiness");
    show();
    expect(await screen.findByText(/A routine is being generated/)).toBeTruthy();
    expect(check).not.toHaveBeenCalled();
  });

  it("offers another try when the engine does not answer", async () => {
    vi.spyOn(assignments, "fetchDistributionBoardSnapshot").mockResolvedValue(board);
    const check = vi
      .spyOn(engine, "checkReadiness")
      .mockRejectedValueOnce(new Error("The engine did not answer."))
      .mockResolvedValue(report([row()]));
    show();
    expect((await screen.findByRole("alert")).textContent).toContain("The engine did not answer.");
    fireEvent.click(screen.getByRole("button", { name: "Try Again" }));
    expect(await screen.findByTestId("room-ring-theory")).toBeTruthy();
    expect(check).toHaveBeenCalledTimes(2);
  });

  it("says what is missing when there is nothing to count", () => {
    view({ status: "no-distribution" });
    expect(screen.getByRole("link").getAttribute("href")).toBe(
      "/admin/timetable/course-assignments",
    );
    cleanup();
    view({ status: "not-counted" });
    expect(screen.getByRole("link").getAttribute("href")).toBe("/admin/routine");
    cleanup();
    view({ status: "ready", capacity: PREVIEW_ROOM_CAPACITY });
    expect(screen.getAllByRole("button")).toHaveLength(4);
  });
});
