import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MotionConfig } from "motion/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { ThemeProvider } from "@/shared/theme/ThemeProvider";
import { TimetableSettingsPage } from "@/features/admin/pages/TimetableSettingsPage";
import * as settingsService from "@/features/admin/services/settingsService";
import { GenerateRoutineTab } from "@/features/routine/components/GenerateRoutineTab";
import { assembleEngineConfigFromRecords } from "@/features/routine/services/buildEngineConfig";

vi.mock("sonner", () => ({
  Toaster: () => null,
  toast: {
    dismiss: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    message: vi.fn(),
    warning: vi.fn(),
  },
}));

vi.mock("@/features/auth/AuthProvider", () => ({
  useAuth: () => ({
    status: "authenticated",
    isDevPreview: true,
    profile: {
      id: "admin-1",
      name: "Committee Chair",
      email: "committee.cse@lus.ac.bd",
      role: "admin",
    },
    signOut: vi.fn().mockResolvedValue(undefined),
  }),
}));

beforeEach(() => {
  const store = new Map<string, string>();
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: {
      get length() {
        return store.size;
      },
      clear: () => store.clear(),
      getItem: (key: string) => store.get(key) ?? null,
      key: (i: number) => Array.from(store.keys())[i] ?? null,
      removeItem: (key: string) => store.delete(key),
      setItem: (key: string, value: string) => store.set(key, value),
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
      dispatchEvent: vi.fn(),
    }),
  });
  Element.prototype.scrollIntoView = vi.fn();
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  await settingsService.saveTimetableSettings(
    settingsService.getDefaultSettings(),
    true,
  );
});

function wrap(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ThemeProvider>
        <MotionConfig reducedMotion="user">
          <TooltipProvider>
            <MemoryRouter>{ui}</MemoryRouter>
          </TooltipProvider>
        </MotionConfig>
      </ThemeProvider>
    </QueryClientProvider>,
  );
}

describe("Schedule Non-Numeric & Retake Cohorts Toggle", () => {
  it("detects missing schedule_external_cohorts column errors for safe DB schema fallback", () => {
    expect(
      settingsService.isMissingScheduleExternalCohortsColumnError({
        code: "42703",
        message: 'column timetable_settings.schedule_external_cohorts does not exist',
      }),
    ).toBe(true);
    expect(
      settingsService.isMissingScheduleExternalCohortsColumnError({
        code: "PGRST204",
        message: "Could not find the 'schedule_external_cohorts' column of 'timetable_settings'",
      }),
    ).toBe(true);
    expect(
      settingsService.isMissingScheduleExternalCohortsColumnError({
        code: "42703",
        message: 'column timetable_settings.friday_jummah_period does not exist',
      }),
    ).toBe(false);
  });

  it("saves and loads schedule_external_cohorts cleanly and forwards it in buildEngineConfig", async () => {
    const defaults = settingsService.getDefaultSettings();
    expect(defaults.schedule_external_cohorts).toBe(false);

    const saved = await settingsService.saveTimetableSettings(
      { ...defaults, schedule_external_cohorts: true },
      true,
    );
    expect(saved.schedule_external_cohorts).toBe(true);

    const loaded = await settingsService.fetchTimetableSettings(true);
    expect(loaded.schedule_external_cohorts).toBe(true);

    const assembledOn = assembleEngineConfigFromRecords({
      rooms: [],
      faculty: [],
      eligibility: [],
      settings: loaded,
      hasSettings: true,
    });
    expect(assembledOn.config.schedule_external_cohorts).toBe(true);
    expect(assembledOn.config.settings.schedule_external_cohorts).toBe(true);
    expect(assembledOn.config.settings.service_scope).toBe("resource_only");

    const assembledOff = assembleEngineConfigFromRecords({
      rooms: [],
      faculty: [],
      eligibility: [],
      settings: { ...loaded, schedule_external_cohorts: false },
      hasSettings: true,
    });
    expect(assembledOff.config.schedule_external_cohorts).toBe(false);
    expect(assembledOff.config.settings.schedule_external_cohorts).toBe(false);
  });

  it("renders plain-English toggle in TimetableSettingsPage distinct from External Service Course Handling", async () => {
    wrap(<TimetableSettingsPage />);

    const rulesTab = await screen.findByRole("tab", { name: /Rules|Blocks/i });
    fireEvent.click(rulesTab);

    expect(
      await screen.findByText("Schedule Non-Numeric & Retake Cohorts"),
    ).toBeTruthy();
    expect(
      screen.getByText(/non-numeric or Retake groups taught by CSE faculty/i),
    ).toBeTruthy();
    expect(screen.getByText("Only Mark Teacher Busy (Default)")).toBeTruthy();
    expect(screen.getByText("Schedule Classes & Rooms")).toBeTruthy();
    expect(screen.getByText("External Service Course Handling")).toBeTruthy();

    const busyBtn = screen.getByTestId("external-cohorts-busy-only-btn");
    const scheduleBtn = screen.getByTestId("external-cohorts-schedule-btn");
    expect(busyBtn.getAttribute("aria-pressed")).toBe("true");
    expect(scheduleBtn.getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(scheduleBtn);
    await waitFor(() => {
      expect(scheduleBtn.getAttribute("aria-pressed")).toBe("true");
      expect(busyBtn.getAttribute("aria-pressed")).toBe("false");
    });
  });

  it("pre-fills GenerateRoutineTab from saved setting and allows run-time toggling", async () => {
    const defaults = settingsService.getDefaultSettings();
    await settingsService.saveTimetableSettings(
      { ...defaults, schedule_external_cohorts: true },
      true,
    );

    wrap(<GenerateRoutineTab onInspectInGrid={vi.fn()} />);

    const scheduleBtn = await screen.findByTestId(
      "generate-external-cohorts-schedule-btn",
    );
    const busyBtn = screen.getByTestId("generate-external-cohorts-busy-only-btn");

    await waitFor(() => {
      expect(scheduleBtn.getAttribute("aria-pressed")).toBe("true");
    });
    expect(busyBtn.getAttribute("aria-pressed")).toBe("false");
    expect(
      screen.queryByTestId("generate-external-cohorts-override-badge"),
    ).toBeNull();

    fireEvent.click(busyBtn);
    await waitFor(() => {
      expect(busyBtn.getAttribute("aria-pressed")).toBe("true");
      expect(
        screen.getByTestId("generate-external-cohorts-override-badge"),
      ).toBeTruthy();
    });
  });
});
