import fs from "node:fs";
import path from "node:path";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MotionConfig } from "motion/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DigitPopIn } from "@/features/admin/components/DigitPopIn";
import { AdminDashboardView } from "@/features/admin/pages/AdminDashboardPage";
import type { AdminDashboardCounts } from "@/features/admin/services/adminDashboardService";
import {
  aggregateRoomLoad,
  deriveRoomCoverageMetrics,
} from "@/features/admin/services/dashboardMetrics";

function makeCounts(
  overrides: Partial<AdminDashboardCounts> = {},
): AdminDashboardCounts {
  return {
    profiles: 148,
    routines: 120,
    notifications: 18,
    timetableRooms: 20,
    timetableFaculty: 28,
    timetableCourseEligibility: 84,
    activeVersionLabel: "Spring 2026 · v2026.2",
    checkedAt: "2026-11-28T10:00:00.000Z",
    source: "supabase",
    batchLoadSummary: [
      { batch: "Batch 58", slots: 60 },
      { batch: "Batch 59", slots: 60 },
    ],
    roomCategorySummary: [],
    dailySlotLoadSummary: [
      { day: "Sunday", shortDay: "Sun", slots: 28 },
      { day: "Monday", shortDay: "Mon", slots: 26 },
      { day: "Tuesday", shortDay: "Tue", slots: 24 },
      { day: "Wednesday", shortDay: "Wed", slots: 22 },
      { day: "Thursday", shortDay: "Thu", slots: 20 },
    ],
    r7AdvisoryCount: 0,
    activeRoutineEntries: 120,
    distinctNonTbaRooms: 12,
    tbaRoomEntriesCount: 0,
    roomCoveragePct: 60,
    roomLoadSummary: [
      { room: "RAB-302", classes: 24 },
      { room: "ACL-1", classes: 18 },
    ],
    whitelists: 6,
    resources: 14,
    latestSolverRun: {
      id: "run-1",
      semesterLabel: "Spring 2026 · v2026.2",
      status: "done",
      rowCount: 120,
      createdAt: "2026-11-28T09:30:00.000Z",
    },
    ...overrides,
  };
}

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

describe("Stage 3 Dynamic Command Dashboard & Verified Telemetry", () => {
  it("computes Room Coverage excluding blank/TBA rooms and counts TBA entries accurately", () => {
    const rows = [
      { room: "RAB-302", is_active: true },
      { room: "rab-302 ", is_active: true },
      { room: "ACL-1", is_active: true },
      { room: "TBA", is_active: true },
      { room: " tba ", is_active: true },
      { room: "", is_active: true },
      { room: null, is_active: true },
      { room: "RKB-201", is_active: false }, // inactive row ignored
    ];

    const coverage = deriveRoomCoverageMetrics(rows, 10);
    expect(coverage.activeEntriesCount).toBe(7);
    expect(coverage.distinctNonTbaRooms).toBe(2);
    expect(coverage.tbaRoomEntriesCount).toBe(4);
    expect(coverage.roomCoveragePct).toBe(20);

    const roomLoad = aggregateRoomLoad(rows);
    expect(roomLoad).toEqual([
      { room: "RAB-302", classes: 2 },
      { room: "ACL-1", classes: 1 },
    ]);
  });

  it("enforces strict terminology: Room Coverage, Scheduled Classes by Room, Configured Inputs Present — zero Utilization/Ready mislabels or invented % thresholds", () => {
    render(
      <MemoryRouter>
        <AdminDashboardView
          data={makeCounts()}
          isLoading={false}
          isFetching={false}
          isError={false}
          onRefresh={vi.fn()}
        />
      </MemoryRouter>,
    );

    const bodyText = document.body.textContent ?? "";
    expect(bodyText).toContain("Room Coverage");
    expect(bodyText).toContain("Configured Inputs Present");
    expect(bodyText).not.toMatch(/Room Utilization/i);
    expect(bodyText).not.toMatch(/Capacity Utilization/i);
    expect(bodyText).not.toMatch(/Operationally Ready/i);
    expect(bodyText).not.toMatch(/Operational Readiness/i);
    expect(bodyText).not.toMatch(/<= ?22%|> ?28%/);

    // Switch to By Room tab and verify honest label
    fireEvent.click(screen.getByRole("tab", { name: "By Room" }));
    expect(document.body.textContent).toContain("Scheduled Classes by Room");
    expect(document.body.textContent).not.toMatch(/Room Utilization/i);
  });

  it("DigitPopIn updates cleanly on value change, uses zero blur(), and respects reduced motion", () => {
    const { container, rerender } = render(
      <MotionConfig reducedMotion="never">
        <DigitPopIn value={796} />
      </MotionConfig>,
    );
    expect(container.textContent).toBe("796");

    rerender(
      <MotionConfig reducedMotion="never">
        <DigitPopIn value={804} />
      </MotionConfig>,
    );
    expect(container.textContent).toBe("804");
    expect(container.innerHTML).not.toMatch(/blur\(/i);

    rerender(
      <MotionConfig reducedMotion="always">
        <DigitPopIn value={812} />
      </MotionConfig>,
    );
    expect(container.textContent).toBe("812");

    const digitSrc = fs.readFileSync(
      path.resolve(
        __dirname,
        "../../src/features/admin/components/DigitPopIn.tsx",
      ),
      "utf8",
    );
    expect(digitSrc).not.toMatch(/blur\(/i);
  });

  it("switches RoutineDistributionExplorer By Day | By Batch | By Room via role=tablist/tab and updates aria-live readout", () => {
    render(
      <MemoryRouter>
        <AdminDashboardView
          data={makeCounts()}
          isLoading={false}
          isFetching={false}
          isError={false}
          onRefresh={vi.fn()}
        />
      </MemoryRouter>,
    );

    const dayTab = screen.getByRole("tab", { name: "By Day" });
    const batchTab = screen.getByRole("tab", { name: "By Batch" });
    const roomTab = screen.getByRole("tab", { name: "By Room" });

    expect(dayTab.getAttribute("aria-selected")).toBe("true");
    const readout = screen.getByTestId("distribution-readout-strip");
    expect(readout.getAttribute("aria-live")).toBe("polite");
    expect(readout.textContent).toContain("Sunday");

    fireEvent.click(batchTab);
    expect(batchTab.getAttribute("aria-selected")).toBe("true");
    expect(readout.textContent).toContain("Batch 58");

    fireEvent.click(roomTab);
    expect(roomTab.getAttribute("aria-selected")).toBe("true");
    expect(readout.textContent).toContain("Room RAB-302");
  });

  it("renders all async states (loading, empty, recoverable error + Retry, and TBA warning strip)", () => {
    const onRefresh = vi.fn();
    const { rerender } = render(
      <MemoryRouter>
        <AdminDashboardView
          isLoading={true}
          isFetching={false}
          isError={false}
          onRefresh={onRefresh}
        />
      </MemoryRouter>,
    );
    expect(screen.getByLabelText("Loading command center")).toBeDefined();

    rerender(
      <MemoryRouter>
        <AdminDashboardView
          isLoading={false}
          isFetching={false}
          isError={true}
          errorMessage="Supabase timeout"
          onRefresh={onRefresh}
        />
      </MemoryRouter>,
    );
    expect(screen.getByRole("alert").textContent).toContain("Supabase timeout");
    fireEvent.click(screen.getByRole("button", { name: /Retry Refresh/i }));
    expect(onRefresh).toHaveBeenCalledTimes(1);

    rerender(
      <MemoryRouter>
        <AdminDashboardView
          data={makeCounts({
            routines: 0,
            activeRoutineEntries: 0,
            timetableRooms: 0,
            timetableFaculty: 0,
            timetableCourseEligibility: 0,
            batchLoadSummary: [],
            dailySlotLoadSummary: [],
            roomLoadSummary: [],
            distinctNonTbaRooms: 0,
            tbaRoomEntriesCount: 0,
            roomCoveragePct: null,
            latestSolverRun: null,
          })}
          isLoading={false}
          isFetching={false}
          isError={false}
          onRefresh={onRefresh}
        />
      </MemoryRouter>,
    );
    expect(document.body.textContent).toContain(
      "Prepare your semester configuration",
    );
    expect(document.body.textContent).toContain("No recorded solver run yet.");
    expect(screen.queryByTestId("dashboard-tba-warning")).toBeNull();

    rerender(
      <MemoryRouter>
        <AdminDashboardView
          data={makeCounts({ tbaRoomEntriesCount: 3 })}
          isLoading={false}
          isFetching={false}
          isError={false}
          onRefresh={onRefresh}
        />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("dashboard-tba-warning").textContent).toContain(
      "3 active routine entries have an unassigned (TBA) room",
    );
  });

  it("renders compact BentoGauge inside room-coverage-ring with 48+1 ticks for Scheduling Health and 4 direct-link KPI MagicCards", () => {
    render(
      <MemoryRouter>
        <AdminDashboardView
          data={makeCounts()}
          isLoading={false}
          isFetching={false}
          isError={false}
          onRefresh={vi.fn()}
        />
      </MemoryRouter>,
    );

    const ring = screen.getByTestId("room-coverage-ring");
    const meter = within(ring).getByRole("meter", { name: "Scheduling Health" });
    expect(meter.getAttribute("aria-valuenow")).toBe("100");
    expect(ring.querySelectorAll("[data-gauge-tick]").length).toBe(49);
    expect(ring.textContent).toContain("Room Coverage");
    expect(ring.textContent).toContain("12 / 20");
    expect(ring.textContent).toContain("(60%)");
    expect(ring.textContent).toContain("Healthy");

    const kpiStrip = screen.getByTestId("dashboard-kpi-strip");
    const expectedLinks = [
      { label: /Active Routine Entries/i, href: "/admin/routine", num: "120" },
      {
        label: /Configured Faculty/i,
        href: "/admin/timetable/faculty",
        num: "28",
      },
      { label: /Configured Rooms/i, href: "/admin/timetable/rooms", num: "20" },
      {
        label: /Course Eligibility Rules/i,
        href: "/admin/timetable/course-eligibility",
        num: "84",
      },
    ];
    for (const item of expectedLinks) {
      const link = within(kpiStrip).getByRole("link", { name: item.label });
      expect(link.getAttribute("href")).toBe(item.href);
      expect(link.textContent).toContain(item.num);
    }
  });

  it("synchronizes distribution-scrub-rail range slider and pills with aria-live readout across lenses", () => {
    render(
      <MemoryRouter>
        <AdminDashboardView
          data={makeCounts()}
          isLoading={false}
          isFetching={false}
          isError={false}
          onRefresh={vi.fn()}
        />
      </MemoryRouter>,
    );

    const scrubRail = screen.getByTestId("distribution-scrub-rail");
    const scrubber = within(scrubRail).getByRole("slider", {
      name: "Scrub schedule distribution",
    }) as HTMLInputElement;
    const readout = screen.getByTestId("distribution-readout-strip");

    fireEvent.change(scrubber, { target: { value: "2" } });
    expect(readout.textContent).toContain("Tuesday");
    expect(readout.textContent).toContain("24 entries");

    fireEvent.click(within(scrubRail).getByRole("button", { name: "Thu" }));
    expect(scrubber.value).toBe("4");
    expect(readout.textContent).toContain("Thursday");
    expect(readout.textContent).toContain("20 entries");

    fireEvent.click(screen.getByRole("tab", { name: "By Room" }));
    expect(readout.textContent).toContain("Room RAB-302");
    const roomScrubber = screen.getByRole("slider", {
      name: "Scrub schedule distribution",
    }) as HTMLInputElement;
    expect(roomScrubber.value).toBe("0");

    fireEvent.change(roomScrubber, { target: { value: "1" } });
    expect(readout.textContent).toContain("Room ACL-1");
    expect(readout.textContent).toContain("18 entries");
  });

  it("enforces zero filter:blur(, zero color-mix(in oklch, zero synthetic intervals, and zero mislabels across Pass 3 sources", () => {
    const sourceFiles = [
      "../../src/features/admin/components/DashboardCommandHero.tsx",
      "../../src/features/admin/components/RoomCoverageRing.tsx",
      "../../src/features/admin/components/ThresholdMeter.tsx",
      "../../src/features/admin/components/RoutineDistributionExplorer.tsx",
      "../../src/features/admin/components/ConfiguredInputsPipeline.tsx",
      "../../src/features/admin/components/GovernanceLedgerCard.tsx",
      "../../src/features/admin/pages/AdminDashboardPage.tsx",
      "../../src/components/ui/MagicCard.tsx",
      "../../src/features/onboarding/components/MagicCard.tsx",
    ];

    for (const rel of sourceFiles) {
      const src = fs.readFileSync(path.resolve(__dirname, rel), "utf8");
      expect(src).not.toMatch(/blur\(/i);
      expect(src).not.toMatch(/in\s+oklch/i);
      expect(src).not.toMatch(/setInterval\(/);
      expect(src).not.toMatch(/Room Utilization/i);
      expect(src).not.toMatch(/Capacity Utilization/i);
      expect(src).not.toMatch(/Operationally Ready/i);
      expect(src).not.toMatch(/Operational Readiness/i);
    }
  });
});
