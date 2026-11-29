import fs from "node:fs";
import path from "node:path";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MotionConfig } from "motion/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const confettiMock = vi.hoisted(() => vi.fn());

vi.mock("canvas-confetti", () => ({
  default: confettiMock,
}));

import { BentoGauge } from "@/components/ui/BentoGauge";
import { HoldToConfirmButton } from "@/components/ui/HoldToConfirmButton";
import { RollingNumber } from "@/components/ui/RollingNumber";
import { InkPortraitEntry } from "@/features/onboarding/components/InkPortraitEntry";
import { celebrateMilestone } from "@/shared/lib/celebrateMilestone";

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

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete document.documentElement.dataset.theme;
});

describe("Pass 1 Tactile Academic Instrument Foundations", () => {
  beforeEach(() => {
    confettiMock.mockReset();
    mockMatchMedia({ dark: false, reducedMotion: false });
  });

  describe("RollingNumber", () => {
    it("renders exact formatted value, prefix/suffix, and tabular-nums", () => {
      const { rerender } = render(
        <RollingNumber
          value={1248}
          prefix="~"
          suffix=" slots"
          data-testid="rolling-num"
        />,
      );

      const el = screen.getByTestId("rolling-num");
      expect(el.textContent).toBe("~1,248 slots");
      expect(el.className).toContain("tabular-nums");

      rerender(
        <RollingNumber
          value={0.78}
          format={{ style: "percent", maximumFractionDigits: 0 }}
          data-testid="rolling-num"
        />,
      );
      expect(screen.getByTestId("rolling-num").textContent).toBe("78%");
    });
  });

  describe("BentoGauge", () => {
    it("renders 48+1 tick marks, clamps bounded percentage, uses zero blur(), and shows label/caption", () => {
      const { container, rerender } = render(
        <MotionConfig reducedMotion="always">
          <BentoGauge
            value={78}
            label="Room Coverage"
            subCaption="14 of 18 rooms assigned >= 1×"
          />
        </MotionConfig>,
      );

      const ticks = container.querySelectorAll("[data-gauge-tick]");
      expect(ticks.length).toBe(49);
      expect(screen.getByText("Room Coverage")).toBeDefined();
      expect(screen.getByText("14 of 18 rooms assigned >= 1×")).toBeDefined();
      expect(screen.getByText("78%")).toBeDefined();
      expect(container.innerHTML).not.toMatch(/blur\(/i);

      // Clamping > 100 and < 0
      rerender(
        <MotionConfig reducedMotion="always">
          <BentoGauge value={145} label="Room Coverage" />
        </MotionConfig>,
      );
      expect(screen.getByText("100%")).toBeDefined();

      rerender(
        <MotionConfig reducedMotion="always">
          <BentoGauge value={-12} label="Room Coverage" />
        </MotionConfig>,
      );
      expect(screen.getByText("0%")).toBeDefined();

      rerender(
        <MotionConfig reducedMotion="always">
          <BentoGauge value={null} label="Room Coverage" />
        </MotionConfig>,
      );
      expect(screen.getByText("—")).toBeDefined();

      const gaugeSrc = fs.readFileSync(
        path.resolve(__dirname, "../../src/components/ui/BentoGauge.tsx"),
        "utf8",
      );
      expect(gaugeSrc).not.toMatch(/filter:\s*blur\(/i);
    });
  });

  describe("InkPortraitEntry", () => {
    it("renders borderless layout for placeholder stipple bust and supplied photoUrl", () => {
      const { container, rerender } = render(
        <InkPortraitEntry
          name="Fahmid Alam"
          role="Lead Developer / Project Lead"
          affiliation="Dept. of CSE · Leading University, Sylhet"
          statement="Scheduling is an institutional promise between faculty time and campus space."
          isPlaceholder
          variant="lead"
        />,
      );

      const article = screen.getByTestId("ink-portrait-entry");
      expect(article.getAttribute("data-placeholder")).toBe("true");
      expect(article.className).not.toContain("ledger-card");
      expect(screen.getByText("Fahmid Alam")).toBeDefined();
      expect(
        screen.getByText(/Scheduling is an institutional promise/i),
      ).toBeDefined();
      expect(screen.getByTestId("ink-placeholder-bust")).toBeDefined();
      expect(container.querySelector("img")).toBeNull();

      rerender(
        <InkPortraitEntry
          name="Dr. Advisor"
          role="Faculty Supervisor"
          affiliation="Dept. of CSE · Leading University, Sylhet"
          statement="Deterministic constraints keep academic policy transparent."
          photoUrl="/assets/advisor-ink.png"
          inkPolarity="dark-ink"
          href="https://example.edu/advisor"
          linkLabel="Faculty profile"
        />,
      );

      const img = screen.getByAltText("Dr. Advisor — Faculty Supervisor");
      expect(img.getAttribute("src")).toBe("/assets/advisor-ink.png");
      expect(img.getAttribute("data-ink-polarity")).toBe("dark-ink");
      expect(
        screen.getByTestId("ink-portrait-entry").getAttribute("data-placeholder"),
      ).toBe("false");
      expect(screen.getByRole("link", { name: /Faculty profile/i })).toBeDefined();
    });
  });

  describe("HoldToConfirmButton", () => {
    it("cancels on early release, confirms after hold duration, and supports Enter/Space", () => {
      vi.useFakeTimers();
      let now = 1000;
      vi.spyOn(performance, "now").mockImplementation(() => now);

      const rafQueue: Array<{ id: number; cb: FrameRequestCallback }> = [];
      let nextRafId = 1;
      vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
        const id = nextRafId++;
        rafQueue.push({ id, cb });
        return id;
      });
      vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
        const idx = rafQueue.findIndex((item) => item.id === id);
        if (idx >= 0) rafQueue.splice(idx, 1);
      });

      const onConfirm = vi.fn();
      render(
        <MotionConfig reducedMotion="never">
          <HoldToConfirmButton
            label="Publish to Active Routine"
            holdDurationMs={800}
            onConfirm={onConfirm}
          />
        </MotionConfig>,
      );

      const btn = screen.getByTestId("hold-to-confirm-button");

      // 1. Early release cancels without confirming
      fireEvent.pointerDown(btn, { pointerType: "mouse", button: 0 });
      expect(btn.getAttribute("data-hold-status")).toBe("holding");

      now += 300;
      act(() => {
        const frame = rafQueue.shift();
        frame?.cb(now);
      });
      fireEvent.pointerUp(btn);
      expect(btn.getAttribute("data-hold-status")).toBe("hint");
      expect(onConfirm).not.toHaveBeenCalled();

      // 2. Complete hold confirms after 800ms
      fireEvent.pointerDown(btn, { pointerType: "mouse", button: 0 });
      now += 850;
      act(() => {
        const frame = rafQueue.shift();
        frame?.cb(now);
      });
      expect(btn.getAttribute("data-hold-status")).toBe("confirmed");
      expect(onConfirm).toHaveBeenCalledTimes(1);

      act(() => {
        vi.advanceTimersByTime(1500);
      });
      expect(btn.getAttribute("data-hold-status")).toBe("idle");

      // 3. Keyboard Enter and Space confirm cleanly
      fireEvent.keyDown(btn, { key: "Enter" });
      expect(onConfirm).toHaveBeenCalledTimes(2);

      act(() => {
        vi.advanceTimersByTime(1500);
      });

      fireEvent.keyDown(btn, { key: " " });
      expect(onConfirm).toHaveBeenCalledTimes(3);
    });
  });

  describe("celebrateMilestone", () => {
    it("skips firing under prefers-reduced-motion: reduce and fires Theme v3 colors when enabled", () => {
      mockMatchMedia({ dark: false, reducedMotion: true });
      const skipped = celebrateMilestone("publish");
      expect(skipped).toBe(false);
      expect(confettiMock).not.toHaveBeenCalled();

      mockMatchMedia({ dark: true, reducedMotion: false });
      document.documentElement.dataset.theme = "dark";
      const firedDark = celebrateMilestone("validation", { x: 0.4, y: 0.5 });
      expect(firedDark).toBe(true);
      expect(confettiMock).toHaveBeenCalledWith(
        expect.objectContaining({
          disableForReducedMotion: true,
          origin: { x: 0.4, y: 0.5 },
          colors: ["#1D9BF0", "#0D9488", "#E2E8F0", "#F59E0B"],
        }),
      );

      document.documentElement.dataset.theme = "light";
      const firedLight = celebrateMilestone("playground");
      expect(firedLight).toBe(true);
      expect(confettiMock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          disableForReducedMotion: true,
          colors: ["#0066CC", "#0F766E", "#0F1419", "#D97706"],
        }),
      );
    });
  });

  describe("app.css @property & @media print invariants", () => {
    it("registers @property state-tone tokens and keeps @media print Landscape A4 intact", () => {
      const css = fs.readFileSync(
        path.resolve(__dirname, "../../src/styles/app.css"),
        "utf8",
      );
      expect(css).toContain("@property --tone-rim");
      expect(css).toContain("@property --tone-glow");
      expect(css).toContain("@property --tone-intensity");
      expect(css).toContain(".academic-grid-backdrop");
      expect(css).toContain(".icon-action-send");
      expect(css).toContain(".popover-origin-motion");
      expect(css).toContain("size: A4 landscape;");
      expect(css).not.toMatch(/color-mix\(\s*in\s+oklch/i);
    });
  });
});
