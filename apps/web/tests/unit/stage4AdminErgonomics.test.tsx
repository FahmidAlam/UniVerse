import fs from "node:fs";
import path from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MotionConfig } from "motion/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { AdminShell } from "@/features/admin/AdminShell";
import { AdminProfilePage } from "@/features/admin/pages/AdminProfilePage";
import { TimetableSettingsPage } from "@/features/admin/pages/TimetableSettingsPage";
import * as profileService from "@/features/admin/services/profileService";
import * as settingsService from "@/features/admin/services/settingsService";
import { AuthProvider } from "@/features/auth/AuthProvider";
import { GenerateRoutineTab } from "@/features/routine/components/GenerateRoutineTab";
import { useRoutineOperationsStore } from "@/features/routine/store/routineOperationsStore";
import { ThemeProvider } from "@/shared/theme/ThemeProvider";

function installDomMocks() {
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
      setItem: (key: string, val: string) => store.set(key, String(val)),
    } satisfies Storage,
  });

  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));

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

  Element.prototype.scrollIntoView = vi.fn();
}

function renderWithAdminProviders(ui: React.ReactNode, initialEntry = "/admin/dashboard?preview=admin") {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <ThemeProvider>
      <QueryClientProvider client={qc}>
        <MotionConfig reducedMotion="user">
          <TooltipProvider>
            <AuthProvider>
              <MemoryRouter initialEntries={[initialEntry]}>
                {ui}
              </MemoryRouter>
            </AuthProvider>
          </TooltipProvider>
        </MotionConfig>
      </QueryClientProvider>
    </ThemeProvider>,
  );
}

beforeEach(() => {
  installDomMocks();
  window.history.replaceState(null, "", "/?preview=admin");
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useRoutineOperationsStore.getState().resetSolveState();
});

describe("Stage 4 Admin Shell, 3-Zone Profile, RulerSlider & Active Solver IntersectingRings", () => {
  it("AdminShell persists desktop sidebar collapse, uses <NavLink aria-current=page>, and opens Quick Jump on / only outside inputs", async () => {
    renderWithAdminProviders(
      <Routes>
        <Route path="/admin" element={<AdminShell />}>
          <Route path="dashboard" element={<div>Dashboard Body <input aria-label="Test field" /></div>} />
          <Route path="profile" element={<div>Profile Body</div>} />
        </Route>
      </Routes>,
      "/admin/dashboard?preview=admin",
    );

    const sidebar = screen.getByTestId("desktop-admin-sidebar");
    expect(sidebar.getAttribute("data-collapsed")).toBe("false");

    // Sidebar nav uses <NavLink aria-current="page"> (zero role="tablist")
    const nav = screen.getByRole("navigation", { name: "Administrator navigation" });
    expect(nav.querySelectorAll('[role="tablist"]').length).toBe(0);
    const activeLink = nav.querySelector('a[aria-current="page"]');
    expect(activeLink?.textContent).toContain("Dashboard");

    const toggleBtn = screen.getByTestId("sidebar-collapse-toggle");
    expect(toggleBtn.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(toggleBtn);
    expect(sidebar.getAttribute("data-collapsed")).toBe("true");
    expect(window.localStorage.getItem("universe-sidebar-collapsed")).toBe("true");

    // Pressing `/` inside an input must NOT open Quick Jump
    const input = screen.getByLabelText("Test field");
    input.focus();
    fireEvent.keyDown(input, { key: "/" });
    expect(screen.queryByTestId("command-palette-dialog")).toBeNull();

    // Pressing `/` outside inputs opens Quick Jump
    fireEvent.keyDown(window, { key: "/" });
    expect(await screen.findByTestId("command-palette-dialog")).toBeDefined();
  });

  it("AdminProfilePage renders 3 zones, copies email, submits strictly { name, department, designation, teacher_code }, and omits file inputs", async () => {
    const updateSpy = vi.spyOn(profileService, "updateOwnProfile");
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    renderWithAdminProviders(<AdminProfilePage />, "/admin/profile?preview=admin");

    expect(await screen.findByTestId("profile-zone-identity")).toBeDefined();
    expect(screen.getByTestId("profile-zone-details")).toBeDefined();
    expect(screen.getByTestId("profile-zone-security")).toBeDefined();
    expect(document.querySelector('input[type="file"]')).toBeNull();

    // Copy email via ActionCopyButton
    const copyBtn = screen.getByRole("button", { name: /Copy email/i });
    fireEvent.click(copyBtn);
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith("committee.cse@lus.ac.bd");
    });

    // Update name and submit strictly permitted fields
    const nameInput = screen.getByLabelText("Full Name") as HTMLInputElement;
    fireEvent.change(nameInput, { target: { value: "Dr. Updated Chair" } });
    fireEvent.click(screen.getByRole("button", { name: /Save Profile/i }));

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledTimes(1);
    });
    const [, submittedPayload] = updateSpy.mock.calls[0]!;
    expect(Object.keys(submittedPayload).sort()).toEqual([
      "department",
      "designation",
      "name",
      "teacher_code",
    ]);
  });

  it("GenerateRoutineTab syncs Solver Time Limit RulerSlider and renders IntersectingRings strictly while active", () => {
    const { container, rerender } = renderWithAdminProviders(
      <GenerateRoutineTab onInspectInGrid={vi.fn()} onOpenDistributionSheet={vi.fn()} />,
      "/admin/routine?tab=generate&preview=admin",
    );

    const slider = screen.getByRole("slider", { name: "Solver Time Limit" });
    const numInput = screen.getByRole("spinbutton", {
      name: "Solver Time Limit numeric input",
    }) as HTMLInputElement;
    expect(numInput.value).toBe("180");

    fireEvent.change(numInput, { target: { value: "240" } });
    expect(slider.getAttribute("aria-valuenow")).toBe("240");

    // Idle state: no IntersectingRings active
    expect(container.querySelector('svg[data-active="true"]')).toBeNull();

    // Active solving state: IntersectingRings mounts with data-active="true"
    useRoutineOperationsStore.getState().startSubmitting();
    rerender(
      <ThemeProvider>
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <MotionConfig reducedMotion="user">
            <TooltipProvider>
              <AuthProvider>
                <MemoryRouter initialEntries={["/admin/routine?tab=generate&preview=admin"]}>
                  <GenerateRoutineTab onInspectInGrid={vi.fn()} onOpenDistributionSheet={vi.fn()} />
                </MemoryRouter>
              </AuthProvider>
            </TooltipProvider>
          </MotionConfig>
        </QueryClientProvider>
      </ThemeProvider>,
    );
    expect(container.querySelector('svg[data-active="true"]')).not.toBeNull();
  });

  it("TimetableSettingsPage renders RulerSlider for Teaching Weeks and contains zero filter: blur() in Stage 4 files", async () => {
    const defaultSettings = settingsService.getDefaultSettings();
    vi.spyOn(settingsService, "fetchTimetableSettings").mockResolvedValue(defaultSettings);
    renderWithAdminProviders(<TimetableSettingsPage />, "/admin/timetable/settings?preview=admin");

    const weeksInput = (await screen.findByRole("spinbutton", {
      name: /Teaching Weeks \(1–52\) numeric input/i,
    })) as HTMLInputElement;
    expect(weeksInput.value).toBe(String(defaultSettings.weeks_in_term));
    fireEvent.change(weeksInput, { target: { value: "16" } });
    expect(
      screen.getByRole("slider", { name: /Teaching Weeks \(1–52\)/i }).getAttribute("aria-valuenow"),
    ).toBe("16");

    const files = [
      path.resolve(__dirname, "../../src/features/admin/AdminShell.tsx"),
      path.resolve(__dirname, "../../src/features/admin/pages/AdminProfilePage.tsx"),
      path.resolve(__dirname, "../../src/features/admin/pages/TimetableSettingsPage.tsx"),
      path.resolve(__dirname, "../../src/features/admin/pages/CampusBroadcastPage.tsx"),
      path.resolve(__dirname, "../../src/features/routine/pages/AdminRoutinePage.tsx"),
      path.resolve(__dirname, "../../src/features/routine/components/GenerateRoutineTab.tsx"),
      path.resolve(__dirname, "../../src/components/ui/StickyDirtyBar.tsx"),
    ];
    for (const file of files) {
      const src = fs.readFileSync(file, "utf8");
      expect(src, `${path.basename(file)} must not animate filter: blur()`).not.toMatch(
        /blur\(/i,
      );
    }
  });
});
