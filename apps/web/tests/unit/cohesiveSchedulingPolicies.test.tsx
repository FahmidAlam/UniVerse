import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MotionConfig } from "motion/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { ThemeProvider } from "@/shared/theme/ThemeProvider";
import { ManageRoomsPage } from "@/features/admin/pages/ManageRoomsPage";
import { TimetableSettingsPage } from "@/features/admin/pages/TimetableSettingsPage";
import * as roomsService from "@/features/admin/services/roomsService";
import * as settingsService from "@/features/admin/services/settingsService";
import { GenerateRoutineTab } from "@/features/routine/components/GenerateRoutineTab";
import { assembleEngineConfigFromRecords } from "@/features/routine/services/buildEngineConfig";
import {
  classifyScannedCourses,
  encodeRoomPoolOverrideNote,
  parseRoomPoolOverride,
} from "@/features/routine/services/workbookCourseScanner";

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

describe("Cohesive Scheduling Policies: Friday Minimization, Unified Room Pools & CSE Lab Overflow", () => {
  it("detects missing allow_theory_in_cse_labs column errors for safe DB fallback", () => {
    expect(
      settingsService.isMissingAllowTheoryInCseLabsColumnError({
        code: "42703",
        message: "column timetable_settings.allow_theory_in_cse_labs does not exist",
      }),
    ).toBe(true);
    expect(
      settingsService.isMissingAllowTheoryInCseLabsColumnError({
        code: "PGRST204",
        message: "Could not find the 'allow_theory_in_cse_labs' column of 'timetable_settings'",
      }),
    ).toBe(true);
    expect(
      settingsService.isMissingAllowTheoryInCseLabsColumnError({
        code: "42703",
        message: "column timetable_settings.friday_jummah_period does not exist",
      }),
    ).toBe(false);
  });

  it("persists allow_theory_in_cse_labs & friday_penalty and forwards unified 5-type room pools in buildEngineConfig", async () => {
    const defaults = settingsService.getDefaultSettings();
    expect(defaults.allow_theory_in_cse_labs).toBe(false);
    expect(defaults.weights.friday_penalty).toBe(45);

    const saved = await settingsService.saveTimetableSettings(
      {
        ...defaults,
        allow_theory_in_cse_labs: true,
        weights: { ...defaults.weights, friday_penalty: 75 },
      },
      true,
    );
    expect(saved.allow_theory_in_cse_labs).toBe(true);
    expect(saved.weights.friday_penalty).toBe(75);

    const rooms: roomsService.TimetableRoomRecord[] = [
      {
        id: "r-gen",
        name: "RAB-301",
        building: "RAB",
        is_lab: false,
        is_gallery: false,
        capacity: 50,
        is_active: true,
        dept: "CSE",
        available_slots: [{ day: "Sunday", period_idx: 1 }],
      },
      {
        id: "r-gal",
        name: "G1",
        building: "RAB",
        is_lab: false,
        is_gallery: true,
        capacity: 110,
        is_active: true,
        dept: "CSE",
        available_slots: [{ day: "Sunday", period_idx: 2 }],
      },
      {
        id: "r-cse",
        name: "ACL-1",
        building: "RAB",
        is_lab: true,
        is_gallery: false,
        capacity: 45,
        is_active: true,
        dept: "CSE",
        available_slots: [{ day: "Monday", period_idx: 1 }],
      },
      {
        id: "r-ecl",
        name: "ECL-1",
        building: "RAB",
        is_lab: true,
        is_gallery: false,
        capacity: 40,
        is_active: true,
        dept: "EEE",
        room_pool_role: "ecl_lab",
        available_slots: [{ day: "Tuesday", period_idx: 1 }],
      },
      {
        id: "r-phy",
        name: "Physics Lab",
        building: "RKB",
        is_lab: true,
        is_gallery: false,
        capacity: 40,
        is_active: true,
        dept: "PHY",
        room_pool_role: "physics_lab",
        available_slots: [{ day: "Wednesday", period_idx: 1 }],
      },
    ];

    const assembled = assembleEngineConfigFromRecords({
      rooms,
      faculty: [],
      eligibility: [],
      settings: saved,
      hasSettings: true,
      includeGateCFields: true,
    });

    expect(assembled.config.allow_theory_in_cse_labs).toBe(true);
    expect(assembled.config.settings.allow_theory_in_cse_labs).toBe(true);
    expect(assembled.config.policy_snapshot?.allow_theory_in_cse_labs).toBe(true);
    expect(assembled.config.settings.weights.friday_penalty).toBe(75);

    const roleByName = Object.fromEntries(
      assembled.config.rooms.map((r) => [r.name, r.room_pool_role]),
    );
    expect(roleByName).toEqual({
      "RAB-301": "general",
      G1: "gallery",
      "ACL-1": "cse_lab",
      "ECL-1": "ecl_lab",
      "Physics Lab": "physics_lab",
    });

    // Optional available_slots are forwarded for ALL 5 room types, not only ECL & Physics
    for (const r of assembled.config.rooms) {
      expect(r.available_slots).toHaveLength(1);
    }
  });

  it("preserves available_slots and synchronizes is_lab/is_gallery across all 5 room types in toExtendedRoomWritePayload", () => {
    const generalPayload = roomsService.toExtendedRoomWritePayload({
      name: "rab-305",
      is_lab: false,
      is_gallery: false,
      is_active: true,
      room_pool_role: "general",
      available_slots: [{ day: "Sunday", period_idx: 2 }],
    });
    expect(generalPayload.room_pool_role).toBe("general");
    expect(generalPayload.is_lab).toBe(false);
    expect(generalPayload.is_gallery).toBe(false);
    expect(generalPayload.available_slots).toEqual([{ day: "Sunday", period_idx: 2 }]);

    const galleryPayload = roomsService.toExtendedRoomWritePayload({
      name: "g2",
      is_lab: true, // stale flag should normalize to false when role is gallery
      is_gallery: false,
      is_active: true,
      room_pool_role: "gallery",
      available_slots: [{ day: "Monday", period_idx: 3 }],
    });
    expect(galleryPayload.room_pool_role).toBe("gallery");
    expect(galleryPayload.is_lab).toBe(false);
    expect(galleryPayload.is_gallery).toBe(true);
    expect(galleryPayload.available_slots).toEqual([{ day: "Monday", period_idx: 3 }]);

    const cseLabPayload = roomsService.toExtendedRoomWritePayload({
      name: "acl-4",
      is_lab: false, // stale flag should normalize to true when role is cse_lab
      is_gallery: false,
      is_active: true,
      room_pool_role: "cse_lab",
      available_slots: [{ day: "Tuesday", period_idx: 4 }],
    });
    expect(cseLabPayload.room_pool_role).toBe("cse_lab");
    expect(cseLabPayload.is_lab).toBe(true);
    expect(cseLabPayload.is_gallery).toBe(false);
    expect(cseLabPayload.available_slots).toEqual([{ day: "Tuesday", period_idx: 4 }]);
  });

  it("supports gallery override tag in workbookCourseScanner alongside theory/cse_lab/ecl_lab/physics_lab", () => {
    const encoded = encodeRoomPoolOverrideNote("Combined cohort", "gallery");
    expect(encoded).toBe("Combined cohort [pool:gallery]");
    expect(parseRoomPoolOverride(encoded)).toBe("gallery");

    const classified = classifyScannedCourses(
      [
        {
          code: "CSE-1101",
          title: "Structured Programming",
          credit: 3.0,
          conductingDept: "CSE",
          sectionCount: 2,
          serviceOfferingCount: 0,
        },
      ],
      [
        {
          id: "c1",
          code: "CSE-1101",
          title: "Structured Programming",
          department_id: null,
          dept_code: "CSE",
          credit: 3.0,
          class_type: "theory",
          is_service: false,
          is_physics_lab: false,
          default_weekly_sessions: 2,
          is_active: true,
          notes: "[pool:gallery]",
          created_at: "",
          updated_at: "",
        },
      ],
    );
    expect(classified[0]?.roomPool).toBe("gallery");
    expect(classified[0]?.isCatalogOverridden).toBe(true);
  });

  it("renders CSE Theory Overflow toggle and Minimize Friday Classes weight in TimetableSettingsPage", async () => {
    wrap(<TimetableSettingsPage />);

    const rulesTab = await screen.findByRole("tab", { name: /Rules|Blocks/i });
    fireEvent.click(rulesTab);

    expect(
      await screen.findByText("CSE Theory Overflow in CSE Labs"),
    ).toBeTruthy();
    const offBtn = screen.getByTestId("cse-lab-overflow-off-btn");
    const onBtn = screen.getByTestId("cse-lab-overflow-on-btn");
    expect(offBtn.getAttribute("aria-pressed")).toBe("true");
    expect(onBtn.getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(onBtn);
    await waitFor(() => {
      expect(onBtn.getAttribute("aria-pressed")).toBe("true");
      expect(offBtn.getAttribute("aria-pressed")).toBe("false");
    });

    const weightsTab = screen.getByRole("tab", { name: /Weights/i });
    fireEvent.click(weightsTab);
    expect(await screen.findByText("Minimize Friday Classes")).toBeTruthy();
    expect(screen.getByTestId("weight-bar-friday_penalty")).toBeTruthy();
  });

  it("pre-fills CSE Theory Overflow toggle in GenerateRoutineTab and supports per-run override", async () => {
    const defaults = settingsService.getDefaultSettings();
    await settingsService.saveTimetableSettings(
      { ...defaults, allow_theory_in_cse_labs: true },
      true,
    );

    wrap(<GenerateRoutineTab onInspectInGrid={vi.fn()} />);

    const onBtn = await screen.findByTestId("generate-cse-lab-overflow-on-btn");
    const offBtn = screen.getByTestId("generate-cse-lab-overflow-off-btn");

    await waitFor(() => {
      expect(onBtn.getAttribute("aria-pressed")).toBe("true");
    });
    expect(offBtn.getAttribute("aria-pressed")).toBe("false");
    expect(
      screen.queryByTestId("generate-cse-lab-overflow-override-badge"),
    ).toBeNull();

    fireEvent.click(offBtn);
    await waitFor(() => {
      expect(offBtn.getAttribute("aria-pressed")).toBe("true");
      expect(
        screen.getByTestId("generate-cse-lab-overflow-override-badge"),
      ).toBeTruthy();
    });
  });

  it("shows unified room availability slot picker for general/gallery/cse_lab rooms in ManageRoomsPage", async () => {
    wrap(<ManageRoomsPage />);

    const addBtn = await screen.findByRole("button", { name: /Add Room/i });
    fireEvent.click(addBtn);

    // Default role is "general", and the availability slot matrix picker must now be visible!
    expect(await screen.findByTestId("room-shared-lab-windows")).toBeTruthy();
    expect(
      screen.getByText(/General Classroom Availability Windows \(Optional\)/i),
    ).toBeTruthy();
  });
});
