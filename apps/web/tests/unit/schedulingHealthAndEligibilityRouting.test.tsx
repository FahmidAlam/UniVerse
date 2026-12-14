import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminDashboardView } from "@/features/admin/pages/AdminDashboardPage";
import type { AdminDashboardCounts } from "@/features/admin/services/adminDashboardService";
import { deriveSchedulingHealth } from "@/features/admin/services/dashboardMetrics";
import { DistributionLedgerStage } from "@/features/scheduling/components/DistributionLedgerStage";

function LocationEcho() {
  const loc = useLocation();
  return <div data-testid="current-location">{loc.pathname}{loc.search}</div>;
}

const SEVEN_PERIODS = [
  { idx: 1, start: "08:50", end: "10:05" },
  { idx: 2, start: "10:10", end: "11:25" },
  { idx: 3, start: "11:30", end: "12:45" },
  { idx: 4, start: "12:50", end: "14:05" },
  { idx: 5, start: "14:30", end: "15:45" },
  { idx: 6, start: "15:50", end: "17:05" },
  { idx: 7, start: "17:10", end: "18:25" },
];

beforeEach(() => {
  globalThis.IntersectionObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof IntersectionObserver;
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Course Eligibility Matrix navigation wiring", () => {
  it("navigates directly to /admin/timetable/course-eligibility (never Dashboard) when clicking Edit Course Eligibility Matrix", () => {
    render(
      <MemoryRouter initialEntries={["/admin/scheduling?stage=distribution"]}>
        <Routes>
          <Route
            path="/admin/scheduling"
            element={
              <DistributionLedgerStage
                mode="live"
                gateA={{ unlocked: true, reason: "Ready" }}
                gateB={{ unlocked: true, reason: "Ready" }}
                revision={null}
                records={[]}
                revisionsList={[]}
                selectedRevisionId={null}
                onSelectRevision={vi.fn()}
                onReloadLiveRevision={vi.fn()}
                onSwitchToPreview={vi.fn()}
                onJumpToStage={vi.fn()}
                highlightRow={null}
              />
            }
          />
          <Route
            path="/admin/timetable/course-eligibility"
            element={
              <div>
                <h1>Course Eligibility Matrix Target</h1>
                <LocationEcho />
              </div>
            }
          />
          <Route
            path="/admin/dashboard"
            element={<div>Unexpected Dashboard Redirect</div>}
          />
          <Route path="*" element={<Navigate to="/admin/dashboard" replace />} />
        </Routes>
      </MemoryRouter>,
    );

    const link = screen.getByTestId("edit-course-eligibility-matrix-link");
    expect(link.textContent).toContain("Edit Course Eligibility Matrix");
    expect(link.getAttribute("href")).toBe("/admin/timetable/course-eligibility");

    fireEvent.click(link);
    expect(screen.getByText("Course Eligibility Matrix Target")).toBeTruthy();
    expect(screen.getByTestId("current-location").textContent).toBe(
      "/admin/timetable/course-eligibility",
    );
    expect(screen.queryByText("Unexpected Dashboard Redirect")).toBeNull();
  });
});

describe("End-to-end Scheduling Health meter calculation and rendering", () => {
  it("reports Healthy (100%) only when rooms, slot headroom, TBA, clashes, and daily load bounds are all nominal", () => {
    const rooms = [
      { name: "RAB-301", is_lab: false, is_gallery: false, is_active: true },
      { name: "RAB-302", is_lab: false, is_gallery: false, is_active: true },
      { name: "ACL-1", is_lab: true, is_gallery: false, is_active: true },
    ];
    const routines = [
      { day: "Sunday", time_start: "08:50", time_end: "10:05", batch: "66", section: "A", room: "RAB-301", teacher_code: "T1", subject_code: "CSE-1101", subject: "Programming", is_active: true, is_service: false },
      { day: "Sunday", time_start: "10:10", time_end: "11:25", batch: "66", section: "A", room: "ACL-1", teacher_code: "T2", subject_code: "CSE-1102", subject: "Programming Lab", is_active: true, is_service: false },
      { day: "Monday", time_start: "08:50", time_end: "10:05", batch: "66", section: "A", room: "RAB-302", teacher_code: "T1", subject_code: "CSE-1103", subject: "Discrete Math", is_active: true, is_service: false },
      { day: "Monday", time_start: "10:10", time_end: "11:25", batch: "66", section: "A", room: "RAB-301", teacher_code: "T2", subject_code: "CSE-1105", subject: "Algorithms", is_active: true, is_service: false },
    ];

    const health = deriveSchedulingHealth({
      routines,
      catalogRooms: rooms,
      settings: {
        working_days: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday"],
        periods: SEVEN_PERIODS,
        blocked_periods: {},
        excluded_periods: [],
        online_periods: [],
        allow_online_periods: false,
      },
      r7AdvisoryCount: 0,
      timetableFacultyCount: 2,
      timetableCourseEligibilityCount: 4,
    });

    expect(health.status).toBe("healthy");
    expect(health.score).toBe(100);
    expect(health.roomCoveragePct).toBe(100);
    expect(health.availableRoomSlots).toBe(3 * 5 * 7);
    expect(health.occupiedRoomSlots).toBe(4);
    expect(health.tbaRoomEntriesCount).toBe(0);
    expect(health.hardClashCount).toBe(0);
  });

  it("refuses to report 100% Healthy when 100% of rooms are used >=1x but slot capacity is tight or faculty hit worst-case 5/day", () => {
    const rooms = [
      { name: "RAB-301", is_lab: false, is_gallery: false, is_active: true },
    ];
    // 1 room x 1 day x 5 periods = 5 available room-slots; all 5 occupied = 100% slot load + 100% peak + faculty 5/day
    const routines = [1, 2, 3, 4, 5].map((idx) => ({
      day: "Sunday",
      time_start: SEVEN_PERIODS[idx - 1]!.start,
      time_end: SEVEN_PERIODS[idx - 1]!.end,
      batch: "66",
      section: "A",
      room: "RAB-301",
      teacher_code: "T1",
      subject_code: `CSE-110${idx}`,
      subject: `Theory ${idx}`,
      is_active: true,
      is_service: false,
    }));

    const health = deriveSchedulingHealth({
      routines,
      catalogRooms: rooms,
      settings: {
        working_days: ["Sunday"],
        periods: SEVEN_PERIODS.slice(0, 5),
        blocked_periods: {},
        excluded_periods: [],
        online_periods: [],
        allow_online_periods: false,
      },
      r7AdvisoryCount: 0,
      timetableFacultyCount: 1,
      timetableCourseEligibilityCount: 5,
    });

    expect(health.roomCoveragePct).toBe(100);
    expect(health.slotLoadPct).toBe(100);
    expect(health.peakSlotPressurePct).toBe(100);
    expect(health.facultyWorstCaseFiveDays).toBe(1);
    expect(health.status).toBe("constrained");
    expect(health.score).not.toBeNull();
    expect(health.score!).toBeLessThanOrEqual(84);
    expect(health.signals.some((s) => s.id === "slot-capacity")).toBe(true);
    expect(health.signals.some((s) => s.id === "faculty-worst-case")).toBe(true);
  });

  it("reports degraded Needs attention state on TBA rooms, clashes, >2-slot section gaps, or >5/day faculty breaches", () => {
    const rooms = [
      { name: "RAB-301", is_lab: false, is_gallery: false, is_active: true },
      { name: "RAB-302", is_lab: false, is_gallery: false, is_active: true },
    ];
    const routines = [
      // Room & teacher clash at Sunday P1 + TBA entry + P1 -> P5 (3-slot gap > 2)
      { day: "Sunday", time_start: "08:50", time_end: "10:05", batch: "66", section: "A", room: "RAB-301", teacher_code: "T1", subject_code: "CSE-1101", subject: "C1", is_active: true, is_service: false },
      { day: "Sunday", time_start: "08:50", time_end: "10:05", batch: "66", section: "B", room: "RAB-301", teacher_code: "T1", subject_code: "CSE-1103", subject: "C2", is_active: true, is_service: false },
      { day: "Sunday", time_start: "14:30", time_end: "15:45", batch: "66", section: "A", room: "TBA", teacher_code: "T2", subject_code: "CSE-1105", subject: "C3", is_active: true, is_service: false },
    ];

    const health = deriveSchedulingHealth({
      routines,
      catalogRooms: rooms,
      settings: {
        working_days: ["Sunday", "Monday"],
        periods: SEVEN_PERIODS,
        blocked_periods: {},
        excluded_periods: [],
        online_periods: [],
        allow_online_periods: false,
      },
      r7AdvisoryCount: 2,
      timetableFacultyCount: 2,
      timetableCourseEligibilityCount: 2,
    });

    expect(health.status).toBe("degraded");
    expect(health.score).not.toBeNull();
    expect(health.score!).toBeLessThanOrEqual(69);
    expect(health.hardClashCount).toBeGreaterThanOrEqual(2);
    expect(health.tbaRoomEntriesCount).toBe(1);
    expect(health.sectionGapBreachCount).toBe(1);
    expect(health.signals.some((s) => s.severity === "critical")).toBe(true);
  });

  it("renders Scheduling Health gauge across healthy, constrained, and degraded states in AdminDashboardView", () => {
    const baseData: AdminDashboardCounts = {
      profiles: 40,
      routines: 60,
      notifications: 4,
      timetableRooms: 10,
      activeRoomsCount: 8,
      timetableFaculty: 12,
      timetableCourseEligibility: 24,
      activeVersionLabel: "Fall 2026",
      checkedAt: "2026-12-14T10:00:00.000Z",
      source: "supabase",
      batchLoadSummary: [{ batch: "66", slots: 60 }],
      roomCategorySummary: [],
      dailySlotLoadSummary: [{ day: "Sunday", shortDay: "Sun", slots: 60 }],
      r7AdvisoryCount: 0,
      activeRoutineEntries: 60,
      distinctNonTbaRooms: 8,
      tbaRoomEntriesCount: 0,
      roomCoveragePct: 100,
    };

    const constrainedHealth = deriveSchedulingHealth({
      fallbackCounts: {
        activeEntriesCount: 60,
        distinctNonTbaRooms: 8,
        activeRoomsCount: 8,
        tbaRoomEntriesCount: 2,
        roomCoveragePct: 100,
      },
      r7AdvisoryCount: 1,
      timetableFacultyCount: 12,
      timetableCourseEligibilityCount: 24,
    });

    const { rerender } = render(
      <MemoryRouter>
        <AdminDashboardView
          data={{
            ...baseData,
            tbaRoomEntriesCount: 2,
            schedulingHealth: constrainedHealth,
          }}
          isLoading={false}
          isFetching={false}
          isError={false}
          onRefresh={vi.fn()}
        />
      </MemoryRouter>,
    );

    const ring = screen.getByTestId("room-coverage-ring");
    expect(ring.getAttribute("data-health-status")).toBe("constrained");
    expect(within(ring).getByTestId("scheduling-health-status-pill").textContent).toContain(
      "Constrained",
    );
    const meter = within(ring).getByRole("meter", { name: "Scheduling Health" });
    expect(Number(meter.getAttribute("aria-valuenow"))).toBeLessThanOrEqual(84);
    expect(ring.textContent).toContain("Unassigned rooms");

    const degradedHealth = deriveSchedulingHealth({
      activeVersionValidation: { ok: false, teacher_clashes: 2, policy_violation_count: 1 },
      fallbackCounts: {
        activeEntriesCount: 60,
        distinctNonTbaRooms: 8,
        activeRoomsCount: 8,
        tbaRoomEntriesCount: 0,
        roomCoveragePct: 100,
      },
      timetableFacultyCount: 12,
      timetableCourseEligibilityCount: 24,
    });

    rerender(
      <MemoryRouter>
        <AdminDashboardView
          data={{
            ...baseData,
            schedulingHealth: degradedHealth,
          }}
          isLoading={false}
          isFetching={false}
          isError={false}
          onRefresh={vi.fn()}
        />
      </MemoryRouter>,
    );

    const degradedRing = screen.getByTestId("room-coverage-ring");
    expect(degradedRing.getAttribute("data-health-status")).toBe("degraded");
    expect(within(degradedRing).getByTestId("scheduling-health-status-pill").textContent).toContain(
      "Needs attention",
    );
    expect(
      Number(
        within(degradedRing)
          .getByRole("meter", { name: "Scheduling Health" })
          .getAttribute("aria-valuenow"),
      ),
    ).toBeLessThanOrEqual(69);
  });
});
