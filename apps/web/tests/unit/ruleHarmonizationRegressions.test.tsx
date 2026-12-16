import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MotionConfig } from "motion/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { RULES, RULE_DOMAINS } from "@/core/rules/ruleRegistry";
import { RoutineDistributionExplorer } from "@/features/admin/components/RoutineDistributionExplorer";
import { ManageFacultyPage } from "@/features/admin/pages/ManageFacultyPage";
import { TimetableSettingsPage } from "@/features/admin/pages/TimetableSettingsPage";
import {
  countR7Advisories,
  getDevPreviewCounts,
} from "@/features/admin/services/adminDashboardService";
import { deriveSchedulingHealth } from "@/features/admin/services/dashboardMetrics";
import { getDefaultPeriods7 } from "@/features/admin/services/settingsService";
import { GenerateRoutineTab } from "@/features/routine/components/GenerateRoutineTab";
import { useRoutineOperationsStore } from "@/features/routine/store/routineOperationsStore";
import { ThemeProvider } from "@/shared/theme/ThemeProvider";

vi.mock("@/features/auth/AuthProvider", () => ({
  useAuth: () => ({
    status: "authenticated",
    isDevPreview: true,
    profile: { id: "admin-1", name: "Chair", role: "admin" },
    signOut: vi.fn(),
  }),
}));

beforeEach(() => {
  const store = new Map<string, string>();
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
      removeItem: (key: string) => store.delete(key),
      clear: () => store.clear(),
    },
  });
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: () => ({
      matches: false,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }),
  });
  Element.prototype.scrollIntoView = vi.fn();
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

function wrap(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <MotionConfig reducedMotion="always">
          <TooltipProvider>
            <MemoryRouter>{ui}</MemoryRouter>
          </TooltipProvider>
        </MotionConfig>
      </ThemeProvider>
    </QueryClientProvider>,
  );
}

describe("validation ledger (GOV-03)", () => {
  it("renders every policy counter it counts in the header, with details", async () => {
    useRoutineOperationsStore.setState({
      jobId: "job-ledger",
      solverPhase: "done",
      candidateResult: {
        rows: [],
        service_rows: [],
        has_workbook: false,
        stats: { status: "FEASIBLE" },
        report: {},
        validation: {
          ok: false,
          room_clashes: 1,
          policy_violations: {
            r10_ecl_window_violations: 2,
            section_min_daily_violations: 0,
          },
          details: { r10_ecl_window_violations: [{ room: "ECL-1" }] },
          soft_metrics: {},
        },
      } as never,
      runWasPrivatePreview: false,
      loadedProfile: null,
    });
    wrap(<GenerateRoutineTab onInspectInGrid={() => {}} />);

    const toggle = await screen.findByRole("button", {
      name: /Validation Diagnostic Ledger/i,
    });
    expect(toggle.textContent).toContain("2 failing / 39 checks");
    if (toggle.getAttribute("aria-expanded") !== "true") fireEvent.click(toggle);

    const ledger = screen.getByTestId("validation-ledger-rows");
    expect(within(ledger).getAllByTestId(/^validation-row-/)).toHaveLength(39);
    const ecl = within(ledger).getByTestId(
      "validation-row-r10_ecl_window_violations",
    );
    expect(ecl.textContent).toContain("ECL Lab Window Violations");
    expect(ecl.textContent).toContain("RM-03");
    expect(ecl.textContent).toContain("ECL-1");
    expect(
      within(ledger).getByTestId("validation-row-tri_semester_room_pool_violations")
        .textContent,
    ).toContain("RM-07");
  });
});

describe("permanent faculty off-days (FAC-04)", () => {
  it("warns when 3 off-days are chosen without authorization", async () => {
    wrap(<ManageFacultyPage />);
    fireEvent.click(await screen.findByRole("button", { name: /Add Faculty/i }));
    for (const day of ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]) {
      const chip = screen.getByRole("button", { name: day });
      const wanted = ["Tue", "Wed", "Thu"].includes(day);
      if ((chip.getAttribute("aria-pressed") === "true") !== wanted) {
        fireEvent.click(chip);
      }
    }
    const advisory = await screen.findByTestId("r7-offday-advisory");
    expect(advisory.textContent).toContain(
      "3 off-days selected without authorization",
    );
  });

  it("counts only unauthorized 3 or more off-days for permanent faculty", () => {
    const four = ["Friday", "Saturday", "Sunday", "Monday"];
    const three = four.slice(0, 3);
    expect(
      countR7Advisories([
        { employment_type: "permanent", off_days: [] },
        { employment_type: "permanent", off_days: ["Friday"] },
        { employment_type: "permanent", off_days: three, allow_three_off_days: true },
        { employment_type: "contractual", off_days: four },
      ]),
    ).toBe(0);
    expect(
      countR7Advisories([
        { employment_type: "permanent", off_days: three },
        { employment_type: "permanent", off_days: four },
      ]),
    ).toBe(2);
  });
});

describe("section gap limit (SEC-03)", () => {
  const periods = getDefaultPeriods7();
  const entry = (idx: number) => ({
    day: "Sunday",
    time_start: `${periods[idx - 1]!.start}:00`,
    time_end: `${periods[idx - 1]!.end}:00`,
    batch: "60",
    section: "A",
    room: "RAB-301",
    teacher_code: `T${idx}`,
    subject_code: `CSE-310${idx}`,
    is_active: true,
  });
  // Periods 1 and 4: two empty periods in between.
  const health = (validation: Record<string, unknown> | null) =>
    deriveSchedulingHealth({
      routines: [entry(1), entry(4)],
      catalogRooms: [
        { name: "RAB-301", is_lab: false, is_gallery: false, is_active: true },
      ],
      settings: {
        working_days: ["Sunday"],
        periods,
        blocked_periods: {},
        excluded_periods: [],
        online_periods: [],
        allow_online_periods: false,
      },
      activeVersionValidation: validation,
      r7AdvisoryCount: 0,
      timetableFacultyCount: 2,
      timetableCourseEligibilityCount: 2,
    });

  it("uses the limit the live routine was generated with, else the ceiling of 2", () => {
    const withCap = (cap: number) =>
      health({ ok: true, soft_metrics: { section_max_internal_gap: { cap } } });
    expect(withCap(1).sectionGapBreachCount).toBe(1);
    expect(withCap(1).signals.find((s) => s.id === "hard-constraints")?.detail).toContain(
      ">1-slot gap",
    );
    expect(withCap(2).sectionGapBreachCount).toBe(0);
    expect(health(null).sectionGapBreachCount).toBe(0);
  });
});

describe("Friday Jummah copy (CAL-03)", () => {
  it.each([
    [5, "Friday P5 reserved for Jummah"],
    [null, null],
    [undefined, null],
  ])("follows the configured period %s", (period, expected) => {
    wrap(
      <RoutineDistributionExplorer
        data={{ ...getDevPreviewCounts(), fridayJummahPeriod: period }}
      />,
    );
    const text = document.body.textContent ?? "";
    if (expected) expect(text).toContain(expected);
    else expect(text).not.toMatch(/Jummah/);
    expect(text).not.toContain("Friday P4");
  });
});

describe("settings policy ledger", () => {
  it("lists every registry rule under its domain with a canonical badge", async () => {
    wrap(<TimetableSettingsPage />);
    fireEvent.click(await screen.findByRole("tab", { name: /Committee Rules/i }));
    for (const rule of RULES) {
      const row = await screen.findByTestId(`policy-ledger-${rule.id}`);
      const domain = RULE_DOMAINS.find((d) => d.prefix === rule.domain)!;
      expect(row.textContent).toContain(rule.id);
      expect(row.textContent).toContain(rule.title);
      expect(row.textContent).toContain(domain.title);
    }
    expect(screen.getByTestId("policy-ledger-CRS-01").textContent).toContain(
      "1.0 cr -> 1/wk",
    );
  });
});
