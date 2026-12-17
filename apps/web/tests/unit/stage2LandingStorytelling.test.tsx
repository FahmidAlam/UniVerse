import fs from "node:fs";
import path from "node:path";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MotionConfig } from "motion/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { LandingPage } from "@/features/auth/pages/LandingPage";
import { BLOCKING_VALIDATION_COUNTERS } from "@/features/routine/services/validationGate";
import { TEAM_ATTRIBUTION } from "@/features/onboarding/data/teamAttribution";
import { ThemeProvider } from "@/shared/theme/ThemeProvider";

function installDomMocks({ desktop = true }: { desktop?: boolean } = {}) {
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
    matches: desktop && query.includes("min-width: 1024px"),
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

  HTMLCanvasElement.prototype.getContext = vi.fn().mockReturnValue(null);
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Stage 2 Public Landing Page (5-Act Storyboard & Pass 2 Craft)", () => {
  beforeEach(() => {
    installDomMocks();
  });

  function renderLanding() {
    return render(
      <ThemeProvider>
        <MotionConfig reducedMotion="user">
          <TooltipProvider>
            <MemoryRouter initialEntries={["/"]}>
              <LandingPage />
            </MemoryRouter>
          </TooltipProvider>
        </MotionConfig>
      </ThemeProvider>,
    );
  }

  it("renders all 5 acts (#overview, #preview, #architecture, #workflow, #team) with zero backend calls", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const { container } = renderLanding();

    expect(container.querySelector("#overview")).not.toBeNull();
    expect(container.querySelector("#preview")).not.toBeNull();
    expect(container.querySelector("#architecture")).not.toBeNull();
    expect(container.querySelector("#workflow")).not.toBeNull();
    expect(container.querySelector("#team")).not.toBeNull();

    // Masthead section links are anchors inside <nav aria-label="Landing sections">
    const nav = screen.getByRole("navigation", { name: "Landing sections" });
    expect(nav.querySelectorAll("a").length).toBe(4);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("keeps Act I hero strictly plain-language with zero CP-SAT, R7, or R1-R16 jargon", () => {
    const { container } = renderLanding();
    const overview = container.querySelector("#overview");
    expect(overview).not.toBeNull();
    const overviewText = overview?.textContent ?? "";
    expect(overviewText).toContain("Leading University, Sylhet");
    expect(overviewText).toContain("Open Admin Console");
    expect(overviewText).toContain("Try Live Schedule Preview");
    expect(overviewText).not.toMatch(/CP-SAT|R7|R1[-–]R16|public\./i);
  });

  it("toggles ConvergenceCanvas between Scattered Inputs and Coordinated via role=tablist/tab", () => {
    renderLanding();

    const scatteredTab = screen.getByRole("tab", { name: "Scattered Inputs" });
    const coordinatedTab = screen.getByRole("tab", { name: "Coordinated" });

    expect(coordinatedTab.getAttribute("aria-selected")).toBe("true");
    expect(scatteredTab.getAttribute("aria-selected")).toBe("false");

    fireEvent.click(scatteredTab);
    expect(scatteredTab.getAttribute("aria-selected")).toBe("true");
    expect(
      screen.getByText(/Four separate inputs before schedule coordination/i),
    ).toBeDefined();

    fireEvent.click(coordinatedTab);
    expect(coordinatedTab.getAttribute("aria-selected")).toBe("true");
    expect(
      screen.getByText(/Four campus inputs unified into one clash-free week/i),
    ).toBeDefined();
  });

  it("supports AcademicLedgerPreview crosshair spotlighting and 3D Stage <-> Flat 2D flattening", () => {
    renderLanding();

    const previewSection = screen.getByRole("region", {
      name: "Illustrative timetable rule preview",
    });
    expect(previewSection.getAttribute("data-stage-mode")).toBe("3d");

    // Clicking a cell auto-flattens stage to 0° and opens the Provenance Bar
    const sunCell = screen.getByTestId("specimen-cell-cse-3101-sun");
    fireEvent.click(sunCell);

    expect(previewSection.getAttribute("data-stage-mode")).toBe("flat");
    const provenance = screen.getByTestId("specimen-provenance-bar");
    expect(provenance.textContent).toContain("Database Management Systems");
    expect(provenance.textContent).toContain("EBH");
    expect(provenance.textContent).toContain("RAB-302");

    // Spotlights both EBH slots across the week while keeping clear trigger functional
    expect(sunCell.getAttribute("data-spotlit")).toBe("true");
    expect(
      screen
        .getByTestId("specimen-cell-cse-3101-ebh-shift")
        .getAttribute("data-spotlit"),
    ).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Clear slot highlight" }));
    expect(screen.queryByTestId("specimen-provenance-bar")).toBeNull();

    // Explicit 3D Stage toggle re-arms stage, Flat 2D flattens it
    fireEvent.click(screen.getByRole("button", { name: "3D Stage" }));
    expect(previewSection.getAttribute("data-stage-mode")).toBe("3d");

    fireEvent.click(screen.getByRole("button", { name: "Flat 2D" }));
    expect(previewSection.getAttribute("data-stage-mode")).toBe("flat");
  });

  it("updates EcosystemTopology caption when a node is clicked or focused", () => {
    renderLanding();

    const caption = screen.getByTestId("topology-caption");
    expect(caption.textContent).toContain("UniVerse CP-SAT Engine:");

    const mobileNode = screen.getAllByTestId("topology-node-mobile-app")[0]!;
    fireEvent.click(mobileNode);
    expect(caption.textContent).toContain("Student & Teacher Mobile App (Flutter):");

    const roomsNode = screen.getAllByTestId("topology-node-rooms")[0]!;
    fireEvent.focus(roomsNode);
    expect(caption.textContent).toContain("Rooms & Lab Pools:");
  });

  it("renders BentoGauge inside Act IV #workflow with the number of blocking validation checks", () => {
    const { container } = renderLanding();

    const workflow = container.querySelector("#workflow");
    expect(workflow).not.toBeNull();

    const gauge = screen.getByTestId("bento-validation-gauge");
    expect(gauge.getAttribute("aria-valuetext")).toBe(`${BLOCKING_VALIDATION_COUNTERS.length}/${BLOCKING_VALIDATION_COUNTERS.length}`);
    expect(gauge.textContent).toContain("Validation Checks");
    expect(workflow?.textContent).toContain("16");
    expect(workflow?.textContent).toContain("Committee rules");
    expect(workflow?.textContent).toContain("Day schedule week");
  });

  it("renders TeamColophon with 4 borderless InkPortraitEntry portraits, emails, and zero private phone/ID PII", () => {
    renderLanding();

    expect(TEAM_ATTRIBUTION.length).toBe(4);
    for (const member of TEAM_ATTRIBUTION) {
      expect(member.isPlaceholder).toBe(false);
      expect(member.photoUrl).toMatch(/^\/images\/team\/.+\.png$/);
      expect(member.darkPhotoUrl).toMatch(/^\/images\/team\/.+-dark\.png$/);
      expect(screen.getByRole("heading", { level: 3, name: member.name })).toBeDefined();
    }

    const colophon = screen.getByTestId("team-colophon");
    const entries = colophon.querySelectorAll(
      "[data-testid='ink-portrait-entry'][data-placeholder='false']",
    );
    expect(entries.length).toBe(4);
    expect(colophon.querySelectorAll("img").length).toBe(4);
    for (const entry of entries) {
      expect(entry.className).not.toContain("ledger-card");
    }

    const colophonText = colophon.textContent ?? "";
    expect(colophonText).toContain("fahmid1094@gmail.com");
    expect(colophonText).toContain("jamaner_cse@lus.ac.bd");
    expect(colophonText).not.toMatch(/0182320012|\+880|01310817573/);
  });

  it("contains zero filter: blur() animations and zero color-mix(in oklch) across landing components", () => {
    const filesToCheck = [
      path.resolve(__dirname, "../../src/features/auth/pages/LandingPage.tsx"),
      path.resolve(__dirname, "../../src/features/auth/PublicAuthLayout.tsx"),
      path.resolve(__dirname, "../../src/features/onboarding/components/RelationalNodeField.tsx"),
      path.resolve(__dirname, "../../src/features/onboarding/components/ChromaticTextReveal.tsx"),
      path.resolve(__dirname, "../../src/features/onboarding/components/MetallicHeroButton.tsx"),
      path.resolve(__dirname, "../../src/features/onboarding/components/ConvergenceCanvas.tsx"),
      path.resolve(__dirname, "../../src/features/onboarding/components/AcademicLedgerPreview.tsx"),
      path.resolve(__dirname, "../../src/features/onboarding/components/AnnotatedText.tsx"),
      path.resolve(__dirname, "../../src/features/onboarding/components/AnimatedBeam.tsx"),
      path.resolve(__dirname, "../../src/features/onboarding/components/EcosystemTopology.tsx"),
      path.resolve(__dirname, "../../src/features/onboarding/components/MagicCard.tsx"),
      path.resolve(__dirname, "../../src/features/onboarding/components/BentoChecklist.tsx"),
      path.resolve(__dirname, "../../src/features/onboarding/components/NumberTicker.tsx"),
      path.resolve(__dirname, "../../src/features/onboarding/components/AcademicBentoGrid.tsx"),
      path.resolve(__dirname, "../../src/features/onboarding/components/InkPortraitEntry.tsx"),
      path.resolve(__dirname, "../../src/features/onboarding/components/TeamColophon.tsx"),
      path.resolve(__dirname, "../../src/components/ui/BentoGauge.tsx"),
      path.resolve(__dirname, "../../src/components/ui/RollingNumber.tsx"),
      path.resolve(__dirname, "../../src/shared/lib/celebrateMilestone.ts"),
    ];

    for (const file of filesToCheck) {
      const src = fs.readFileSync(file, "utf8");
      expect(src, `${path.basename(file)} must not use filter: blur()`).not.toMatch(
        /blur\(/i,
      );
      expect(src, `${path.basename(file)} must not use color-mix(in oklch)`).not.toMatch(
        /color-mix\(\s*in\s+oklch/i,
      );
    }
  });
});
