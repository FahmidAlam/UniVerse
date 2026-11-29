import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

beforeEach(() => {
  cleanup();
});

afterEach(() => {
  cleanup();
});

/* ---------- Mock setup: router + providers ---------- */
vi.mock("@/services/supabase", () => ({
  isSupabaseConfigured: false,
  extractAndScrubInviteHash: () => null,
  adoptInviteSession: vi.fn(),
  mapFriendlyAuthError: (m: string) => m,
  supabase: {
    auth: {
      getSession: vi.fn().mockResolvedValue({
        data: { session: null },
        error: null,
      }),
      onAuthStateChange: vi.fn(() => ({
        data: { subscription: { unsubscribe: vi.fn() } },
      })),
      signOut: vi.fn().mockResolvedValue({}),
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: null, error: null }),
        }),
      }),
    }),
  },
}));

// Minimal motion/react stub — disable all animations in jsdom
vi.mock("motion/react", async () => {
  const actual = await vi.importActual<typeof import("motion/react")>("motion/react");
  return {
    ...actual,
    useReducedMotion: () => true,
  };
});

// ThemeProvider stub
vi.mock("@/shared/theme/ThemeProvider", () => ({
  useTheme: () => ({ preference: "dark", resolvedTheme: "dark", setPreference: vi.fn() }),
  ThemeProvider: ({ children }: { children: React.ReactNode }) => children,
}));

// --- Helpers for testing with react-router ---
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { AuthProvider } from "@/features/auth/AuthProvider";
import { PublicAuthLayout } from "@/features/auth/PublicAuthLayout";
import { LoginPage } from "@/features/auth/pages/LoginPage";
import { ResetPasswordPage } from "@/features/auth/pages/ResetPasswordPage";
import { AccessRequiredPage } from "@/features/auth/pages/AccessRequiredPage";

function renderWithProviders(initialPath: string, element: React.ReactElement) {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <AuthProvider>
        <Routes>
          <Route path="*" element={element} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  );
}

/* ---------- Tests ---------- */

describe("Pass 5A — PublicAuthLayout tactile craft", () => {
  it("renders RelationalNodeField (ambient backdrop) without backend calls", () => {
    render(
      <MemoryRouter initialEntries={["/login"]}>
        <AuthProvider>
          <Routes>
            <Route element={<PublicAuthLayout />}>
              <Route path="/login" element={<LoginPage />} />
            </Route>
          </Routes>
        </AuthProvider>
      </MemoryRouter>,
    );

    // RelationalNodeField renders a canvas with data-testid
    expect(screen.getByTestId("relational-node-field")).toBeDefined();
  });

  it("renders glass-segmented ThemeSwitcher on auth masthead", () => {
    render(
      <MemoryRouter initialEntries={["/login"]}>
        <AuthProvider>
          <Routes>
            <Route element={<PublicAuthLayout />}>
              <Route path="/login" element={<LoginPage />} />
            </Route>
          </Routes>
        </AuthProvider>
      </MemoryRouter>,
    );

    // ThemeSwitcher renders with data-testid="theme-switcher-trigger"
    expect(screen.getByTestId("theme-switcher-trigger")).toBeDefined();
  });

  it("renders interactive 3-stage institutional panel without leaking internal jargon", () => {
    render(
      <MemoryRouter initialEntries={["/login"]}>
        <AuthProvider>
          <Routes>
            <Route element={<PublicAuthLayout />}>
              <Route path="/login" element={<LoginPage />} />
            </Route>
          </Routes>
        </AuthProvider>
      </MemoryRouter>,
    );

    // Should render stage labels
    expect(screen.getByText("Catalog & Off-Day Policy")).toBeDefined();
    expect(screen.getByText("Automated Schedule Validation")).toBeDefined();
    expect(screen.getByText("Campus Web & Mobile Sync")).toBeDefined();

    // Clicking stage 02 updates the live preview badge
    fireEvent.click(screen.getByText("Automated Schedule Validation"));
    expect(
      screen.getByText("Zero Clashes · Zero Double-Bookings · Committee Verified"),
    ).toBeDefined();

    // No jargon leaks
    const body = document.body.textContent ?? "";
    expect(body).not.toContain("public.");
    expect(body).not.toContain("PKCE");
    expect(body).not.toContain("public.whitelists");
    expect(body).not.toContain("Supabase");
  });
});

describe("Pass 5A — LoginPage tactile craft", () => {
  it("uses StatefulButton and preserves email input on error", async () => {
    renderWithProviders("/login", <LoginPage />);

    // StatefulButton renders with data-state attribute
    const submitBtn = screen.getByRole("button", {
      name: /Sign In to Operations Console/i,
    });
    expect(submitBtn.getAttribute("data-state")).toBe("idle");

    const emailInput = screen.getByLabelText(/Institutional Email/i) as HTMLInputElement;
    const passwordInput = screen.getByLabelText(/^Password$/i) as HTMLInputElement;
    fireEvent.change(emailInput, { target: { value: "committee.cse@lus.ac.bd" } });
    fireEvent.change(passwordInput, { target: { value: "wrong-password-123" } });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(submitBtn.getAttribute("data-state")).toBe("error");
    });
    expect(emailInput.value).toBe("committee.cse@lus.ac.bd");
  });

  it("renders zero filter: blur animation styles in the DOM", () => {
    renderWithProviders("/login", <LoginPage />);

    // Scan all elements for inline blur filter styles
    const allElements = document.querySelectorAll("*");
    for (const el of allElements) {
      const style = (el as HTMLElement).style;
      if (style.filter) {
        expect(style.filter).not.toContain("blur(");
      }
    }
  });
});

describe("Pass 5A — ResetPasswordPage live requirement checklist", () => {
  it("updates checklist items accurately as password input satisfies rules", () => {
    renderWithProviders("/reset-password", <ResetPasswordPage />);

    const checklist = screen.getByTestId("password-requirements-checklist");
    const items = within(checklist).getAllByRole("listitem");
    expect(items.length).toBe(4);

    // Initially all met=false
    for (const item of items) {
      expect(item.getAttribute("data-met")).toBe("false");
    }

    const pwInput = screen.getByLabelText(/^New Password$/i);
    const confirmInput = screen.getByLabelText(/^Confirm Password$/i);
    fireEvent.change(pwInput, { target: { value: "Abc1" } });
    // Length & confirm match not met yet, uppercase/number met
    expect(items[0]?.getAttribute("data-met")).toBe("false");
    expect(items[1]?.getAttribute("data-met")).toBe("true");
    expect(items[2]?.getAttribute("data-met")).toBe("true");
    expect(items[3]?.getAttribute("data-met")).toBe("false");

    fireEvent.change(pwInput, { target: { value: "Abcdef1!" } });
    fireEvent.change(confirmInput, { target: { value: "Abcdef1!" } });
    for (const item of items) {
      expect(item.getAttribute("data-met")).toBe("true");
    }
  });
});

describe("Pass 5A — AccessRequiredPage dignity & sign out", () => {
  it("renders Mobile App guidance and Sign Out cleanly", () => {
    renderWithProviders("/access-required", <AccessRequiredPage />);

    // Should render mobile companion text
    expect(
      screen.getByText(/Students & Teachers: Use UniVerse Mobile/i),
    ).toBeDefined();

    // Should render sign out button
    expect(
      screen.getByRole("button", { name: /sign out and switch account/i }),
    ).toBeDefined();
  });
});
