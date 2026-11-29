import fs from "node:fs";
import path from "node:path";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MotionConfig } from "motion/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ActionCopyButton,
  ActionSwapCascade,
} from "@/components/ui/ActionSwapCascade";
import { AnimatedTabs } from "@/components/ui/AnimatedTabs";
import { IntersectingRings } from "@/components/ui/IntersectingRings";
import { RulerSlider } from "@/components/ui/RulerSlider";
import { StatefulButton } from "@/components/ui/StatefulButton";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { BrandWordmark, LedgerMark } from "@/shared/components/LedgerMark";
import {
  THEME_STORAGE_KEY,
  ThemeProvider,
  useTheme,
} from "@/shared/theme/ThemeProvider";
import { ThemeSwitcher } from "@/shared/theme/ThemeSwitcher";

function installMockLocalStorage() {
  const store = new Map<string, string>();
  const storage: Storage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: storage,
  });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.documentElement.classList.remove("theme-transitioning", "theme-switching");
  delete document.documentElement.dataset.theme;
  window.localStorage?.clear?.();
});

function mockMatchMedia(options: { dark?: boolean; reducedMotion?: boolean } = {}) {
  const { dark = false, reducedMotion = false } = options;
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: query.includes("prefers-color-scheme: dark")
      ? dark
      : query.includes("prefers-reduced-motion: reduce")
        ? reducedMotion
        : false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

describe("Stage 1 Visual Foundations & Tactile Primitives", () => {
  beforeEach(() => {
    installMockLocalStorage();
    mockMatchMedia({ dark: false, reducedMotion: false });
  });

  describe("LedgerMark & BrandWordmark", () => {
    it("renders Architectural U-Bridge 32x32 SVG with 2 pillars, 2 keystone/sync rects, and aria-hidden", () => {
      const { container } = render(
        <div>
          <LedgerMark size={24} />
          <BrandWordmark />
        </div>,
      );

      const svg = container.querySelector("svg");
      expect(svg).not.toBeNull();
      expect(svg?.getAttribute("viewBox")).toBe("0 0 32 32");
      expect(svg?.getAttribute("width")).toBe("24");
      expect(svg?.getAttribute("height")).toBe("24");
      expect(svg?.getAttribute("aria-hidden")).toBe("true");

      const paths = svg?.querySelectorAll("path") ?? [];
      const rects = svg?.querySelectorAll("rect") ?? [];
      expect(paths.length).toBe(2);
      expect(rects.length).toBe(2);

      expect(screen.getByText("UniVerse")).toBeDefined();
      expect(screen.queryByText(/Dept\. of CSE/i)).toBeNull();
    });
  });

  describe("ThemeProvider & ThemeSwitcher WAAPI View Transitions", () => {
    function ThemeHarness() {
      const { resolvedTheme, toggleTheme } = useTheme();
      return (
        <div>
          <span data-testid="resolved-theme">{resolvedTheme}</span>
          <button
            type="button"
            data-testid="direct-toggle"
            onClick={() => toggleTheme({ x: 40, y: 20 })}
          >
            Toggle
          </button>
          <ThemeSwitcher variant="glass-segmented" />
        </div>
      );
    }

    it("invokes document.startViewTransition and WAAPI clip-path animate when supported", async () => {
      window.localStorage.setItem(THEME_STORAGE_KEY, "light");

      const animateSpy = vi.fn().mockReturnValue({ finished: Promise.resolve() });
      Object.defineProperty(document.documentElement, "animate", {
        configurable: true,
        writable: true,
        value: animateSpy,
      });

      const startViewTransitionSpy = vi.fn((cb: () => void) => {
        cb();
        return {
          ready: Promise.resolve(),
          finished: Promise.resolve(),
        };
      });
      Object.defineProperty(document, "startViewTransition", {
        configurable: true,
        writable: true,
        value: startViewTransitionSpy,
      });

      render(
        <ThemeProvider>
          <TooltipProvider>
            <ThemeHarness />
          </TooltipProvider>
        </ThemeProvider>,
      );

      expect(screen.getByTestId("resolved-theme").textContent).toBe("light");

      fireEvent.click(screen.getByTestId("theme-option-dark"), {
        clientX: 120,
        clientY: 32,
      });

      expect(startViewTransitionSpy).toHaveBeenCalledTimes(1);
      expect(document.documentElement.dataset.theme).toBe("dark");
      expect(screen.getByTestId("resolved-theme").textContent).toBe("dark");

      await waitFor(() => {
        expect(animateSpy).toHaveBeenCalledTimes(1);
      });

      const [keyframes, timing] = animateSpy.mock.calls[0]!;
      expect(keyframes.clipPath[0]).toContain("circle(0px at 120px 32px)");
      expect(timing.pseudoElement).toBe("::view-transition-new(root)");
      expect(timing.duration).toBe(450);

      await waitFor(() => {
        expect(document.documentElement.classList.contains("theme-transitioning")).toBe(
          false,
        );
      });
    });

    it("falls back synchronously without errors when startViewTransition is absent", () => {
      window.localStorage.setItem(THEME_STORAGE_KEY, "light");
      Object.defineProperty(document, "startViewTransition", {
        configurable: true,
        writable: true,
        value: undefined,
      });

      render(
        <ThemeProvider>
          <TooltipProvider>
            <ThemeHarness />
          </TooltipProvider>
        </ThemeProvider>,
      );

      fireEvent.click(screen.getByTestId("direct-toggle"));
      expect(document.documentElement.dataset.theme).toBe("dark");
      expect(screen.getByTestId("resolved-theme").textContent).toBe("dark");
    });

    it("skips ViewTransition and switches instantaneously when prefers-reduced-motion is matched", () => {
      mockMatchMedia({ dark: false, reducedMotion: true });
      window.localStorage.setItem(THEME_STORAGE_KEY, "light");

      const startViewTransitionSpy = vi.fn();
      Object.defineProperty(document, "startViewTransition", {
        configurable: true,
        writable: true,
        value: startViewTransitionSpy,
      });

      render(
        <ThemeProvider>
          <TooltipProvider>
            <ThemeHarness />
          </TooltipProvider>
        </ThemeProvider>,
      );

      fireEvent.click(screen.getByTestId("theme-option-dark"));
      expect(startViewTransitionSpy).not.toHaveBeenCalled();
      expect(document.documentElement.dataset.theme).toBe("dark");
      expect(screen.getByTestId("resolved-theme").textContent).toBe("dark");
    });
  });

  describe("AnimatedTabs", () => {
    it("enforces role=tablist/tab/aria-selected and ArrowRight/ArrowLeft/Home/End navigation", () => {
      function TabsHarness() {
        const [val, setVal] = useState<"day" | "batch" | "room" | "locked">("day");
        return (
          <AnimatedTabs
            ariaLabel="Dashboard lenses"
            value={val}
            onValueChange={setVal}
            tabs={[
              { value: "day", label: "By Day", panelId: "panel-day" },
              { value: "batch", label: "By Batch", panelId: "panel-batch" },
              { value: "locked", label: "Locked", disabled: true },
              { value: "room", label: "By Room", panelId: "panel-room" },
            ]}
          />
        );
      }

      render(<TabsHarness />);

      const tablist = screen.getByRole("tablist", { name: "Dashboard lenses" });
      expect(tablist).toBeDefined();

      const dayTab = screen.getByRole("tab", { name: "By Day" });
      const batchTab = screen.getByRole("tab", { name: "By Batch" });
      const roomTab = screen.getByRole("tab", { name: "By Room" });

      expect(dayTab.getAttribute("aria-selected")).toBe("true");
      expect(dayTab.getAttribute("aria-controls")).toBe("panel-day");
      expect(batchTab.getAttribute("aria-selected")).toBe("false");

      fireEvent.keyDown(dayTab, { key: "ArrowRight" });
      expect(batchTab.getAttribute("aria-selected")).toBe("true");

      // Skips disabled "Locked" tab
      fireEvent.keyDown(batchTab, { key: "ArrowRight" });
      expect(roomTab.getAttribute("aria-selected")).toBe("true");

      fireEvent.keyDown(roomTab, { key: "Home" });
      expect(dayTab.getAttribute("aria-selected")).toBe("true");

      fireEvent.keyDown(dayTab, { key: "End" });
      expect(roomTab.getAttribute("aria-selected")).toBe("true");

      fireEvent.keyDown(roomTab, { key: "ArrowLeft" });
      expect(batchTab.getAttribute("aria-selected")).toBe("true");
    });
  });

  describe("StatefulButton & ActionSwapCascade", () => {
    it("renders idle/loading/success/error states, locks while loading, and uses zero blur()", () => {
      const { rerender, container } = render(
        <StatefulButton state="idle" loadingText="Publishing..." successText="Published" errorText="Retry Save">
          Publish Routine
        </StatefulButton>,
      );

      let btn = screen.getByRole("button", { name: /Publish Routine/i });
      expect(btn.hasAttribute("disabled")).toBe(false);
      expect(btn.getAttribute("aria-busy")).toBe("false");

      rerender(
        <StatefulButton state="loading" loadingText="Publishing..." successText="Published" errorText="Retry Save">
          Publish Routine
        </StatefulButton>,
      );
      btn = screen.getByRole("button");
      expect(btn.hasAttribute("disabled")).toBe(true);
      expect(btn.getAttribute("aria-busy")).toBe("true");
      expect(btn.textContent).toContain("Publishing...");

      rerender(
        <StatefulButton state="success" loadingText="Publishing..." successText="Published" errorText="Retry Save">
          Publish Routine
        </StatefulButton>,
      );
      expect(screen.getByRole("button").textContent).toContain("Published");

      rerender(
        <StatefulButton state="error" loadingText="Publishing..." successText="Published" errorText="Retry Save">
          Publish Routine
        </StatefulButton>,
      );
      expect(screen.getByRole("button").textContent).toContain("Retry Save");
      expect(container.innerHTML).not.toMatch(/blur\(/i);

      // Verify primitive sources contain zero filter: blur animations
      const uiDir = path.resolve(__dirname, "../../src/components/ui");
      for (const file of ["StatefulButton.tsx", "ActionSwapCascade.tsx", "AnimatedTabs.tsx"]) {
        const src = fs.readFileSync(path.join(uiDir, file), "utf8");
        expect(src).not.toMatch(/blur\(/i);
      }
    });

    it("ActionCopyButton copies text and reverts state cleanly", async () => {
      vi.useFakeTimers();
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText },
      });

      render(
        <div>
          <ActionSwapCascade activeKey="matrix" label="Matrix View" />
          <ActionCopyButton value="CSE-3101" idleLabel="Copy" copiedLabel="Copied" revertMs={1400} />
        </div>,
      );

      expect(screen.getByText("Matrix View")).toBeDefined();

      const copyBtn = screen.getByRole("button", { name: /Copy CSE-3101/i });
      await act(async () => {
        fireEvent.click(copyBtn);
        await Promise.resolve();
      });

      expect(writeText).toHaveBeenCalledWith("CSE-3101");
      expect(copyBtn.getAttribute("data-copied")).toBe("true");
      expect(copyBtn.textContent).toContain("Copied");

      act(() => {
        vi.advanceTimersByTime(1400);
      });
      expect(copyBtn.getAttribute("data-copied")).toBe("false");
      vi.useRealTimers();
    });
  });

  describe("RulerSlider", () => {
    it("syncs numeric input changes, clamps bounds, and supports keyboard arrows", () => {
      function SliderHarness() {
        const [val, setVal] = useState(60);
        return (
          <RulerSlider
            label="Solver Time Limit"
            unit="sec"
            min={30}
            max={300}
            step={15}
            value={val}
            onChange={setVal}
          />
        );
      }

      render(<SliderHarness />);

      const slider = screen.getByRole("slider", { name: "Solver Time Limit" });
      const input = screen.getByRole("spinbutton", {
        name: "Solver Time Limit numeric input",
      }) as HTMLInputElement;

      expect(slider.getAttribute("aria-valuenow")).toBe("60");
      expect(input.value).toBe("60");

      // Keyboard arrow step
      fireEvent.keyDown(slider, { key: "ArrowRight" });
      expect(slider.getAttribute("aria-valuenow")).toBe("75");
      expect(input.value).toBe("75");

      // Direct numeric input
      fireEvent.change(input, { target: { value: "150" } });
      expect(slider.getAttribute("aria-valuenow")).toBe("150");

      // Clamping on blur above max
      fireEvent.change(input, { target: { value: "999" } });
      fireEvent.blur(input);
      expect(slider.getAttribute("aria-valuenow")).toBe("300");
      expect(input.value).toBe("300");

      // Home / End bounds
      fireEvent.keyDown(slider, { key: "Home" });
      expect(slider.getAttribute("aria-valuenow")).toBe("30");
      fireEvent.keyDown(slider, { key: "End" });
      expect(slider.getAttribute("aria-valuenow")).toBe("300");
    });
  });

  describe("IntersectingRings", () => {
    it("renders compact aria-hidden SVG and respects inactive and reduced-motion states", () => {
      const { container, rerender } = render(
        <MotionConfig reducedMotion="never">
          <IntersectingRings active size={30} />
        </MotionConfig>,
      );

      let svg = container.querySelector("svg");
      expect(svg).not.toBeNull();
      expect(svg?.getAttribute("width")).toBe("30");
      expect(svg?.getAttribute("height")).toBe("30");
      expect(svg?.getAttribute("aria-hidden")).toBe("true");
      expect(svg?.getAttribute("data-active")).toBe("true");

      rerender(
        <MotionConfig reducedMotion="always">
          <IntersectingRings active={false} size={28} />
        </MotionConfig>,
      );
      svg = container.querySelector("svg");
      expect(svg?.getAttribute("width")).toBe("28");
      expect(svg?.getAttribute("data-active")).toBe("false");
    });
  });
});
