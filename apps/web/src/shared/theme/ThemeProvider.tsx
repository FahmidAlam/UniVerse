import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";

export type ThemePreference = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

export interface ThemeTransitionOrigin {
  x: number;
  y: number;
}

export const THEME_STORAGE_KEY = "universe-web-theme";

interface ViewTransitionLike {
  ready?: Promise<void>;
  finished?: Promise<void>;
}

type DocumentWithViewTransition = Document & {
  startViewTransition?: (updateCallback: () => void) => ViewTransitionLike;
};

interface ThemeContextValue {
  preference: ThemePreference;
  resolvedTheme: ResolvedTheme;
  setPreference: (next: ThemePreference, origin?: ThemeTransitionOrigin) => void;
  cycleTheme: (origin?: ThemeTransitionOrigin) => void;
  setTheme: (next: ThemePreference, origin?: ThemeTransitionOrigin) => void;
  toggleTheme: (origin?: ThemeTransitionOrigin) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function readStoredPreference(): ThemePreference {
  if (typeof window === "undefined") return "system";
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === "light" || raw === "dark" || raw === "system") {
      return raw;
    }
  } catch {
    // Ignore storage access errors
  }
  return "system";
}

function getSystemDarkMatches(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

function isReducedMotionPreferred(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function applyDocumentTheme(resolved: ResolvedTheme, withTransitionSuppress: boolean) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (withTransitionSuppress) {
    root.classList.add("theme-switching");
  }
  root.dataset.theme = resolved;
  if (withTransitionSuppress) {
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        root.classList.remove("theme-switching");
      });
    });
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setPreferenceState] = useState<ThemePreference>(readStoredPreference);
  const [systemDark, setSystemDark] = useState<boolean>(getSystemDarkMatches);
  const resolvedThemeRef = useRef<ResolvedTheme>(
    preference === "system" ? (systemDark ? "dark" : "light") : preference,
  );

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mql = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (event: MediaQueryListEvent) => {
      setSystemDark(event.matches);
    };
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);

  const resolvedTheme: ResolvedTheme =
    preference === "system" ? (systemDark ? "dark" : "light") : preference;

  resolvedThemeRef.current = resolvedTheme;

  useEffect(() => {
    applyDocumentTheme(resolvedTheme, false);
  }, [resolvedTheme]);

  const setPreference = useCallback(
    (next: ThemePreference, origin?: ThemeTransitionOrigin) => {
      try {
        window.localStorage.setItem(THEME_STORAGE_KEY, next);
      } catch {
        // Ignore storage quota errors
      }

      const nextResolved: ResolvedTheme =
        next === "system" ? (getSystemDarkMatches() ? "dark" : "light") : next;

      if (nextResolved === resolvedThemeRef.current) {
        setPreferenceState(next);
        return;
      }

      const doc = typeof document !== "undefined" ? (document as DocumentWithViewTransition) : null;
      const startViewTransition =
        doc && typeof doc.startViewTransition === "function"
          ? doc.startViewTransition.bind(doc)
          : null;

      if (
        !doc ||
        !startViewTransition ||
        isReducedMotionPreferred() ||
        typeof window === "undefined"
      ) {
        setPreferenceState(next);
        applyDocumentTheme(nextResolved, !isReducedMotionPreferred());
        return;
      }

      const root = doc.documentElement;
      const x = origin?.x ?? window.innerWidth / 2;
      const y = origin?.y ?? window.innerHeight / 2;
      const endRadius = Math.hypot(
        Math.max(x, window.innerWidth - x),
        Math.max(y, window.innerHeight - y),
      );

      root.classList.add("theme-transitioning");

      let transition: ViewTransitionLike;
      try {
        transition = startViewTransition(() => {
          flushSync(() => {
            setPreferenceState(next);
            root.dataset.theme = nextResolved;
          });
        });
      } catch {
        root.classList.remove("theme-transitioning");
        setPreferenceState(next);
        applyDocumentTheme(nextResolved, true);
        return;
      }

      Promise.resolve(transition.ready)
        .then(() => {
          if (typeof root.animate === "function") {
            root.animate(
              {
                clipPath: [
                  `circle(0px at ${x}px ${y}px)`,
                  `circle(${endRadius}px at ${x}px ${y}px)`,
                ],
              },
              {
                duration: 450,
                easing: "cubic-bezier(0.16, 1, 0.3, 1)",
                pseudoElement: "::view-transition-new(root)",
              },
            );
          }
        })
        .catch(() => {
          // Ignore aborted ViewTransition ready rejections on rapid clicks
        });

      Promise.resolve(transition.finished)
        .catch(() => {
          // Ignore aborted ViewTransition finish rejections
        })
        .finally(() => {
          root.classList.remove("theme-transitioning");
        });
    },
    [],
  );

  const cycleTheme = useCallback(
    (origin?: ThemeTransitionOrigin) => {
      const next: ThemePreference =
        preference === "light" ? "dark" : preference === "dark" ? "system" : "light";
      setPreference(next, origin);
    },
    [preference, setPreference],
  );

  const toggleTheme = useCallback(
    (origin?: ThemeTransitionOrigin) => {
      const next: ThemePreference = resolvedThemeRef.current === "dark" ? "light" : "dark";
      setPreference(next, origin);
    },
    [setPreference],
  );

  const value = useMemo<ThemeContextValue>(
    () => ({
      preference,
      resolvedTheme,
      setPreference,
      cycleTheme,
      setTheme: setPreference,
      toggleTheme,
    }),
    [preference, resolvedTheme, setPreference, cycleTheme, toggleTheme],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    return {
      preference: "light",
      resolvedTheme: "light",
      setPreference: () => {},
      cycleTheme: () => {},
      setTheme: () => {},
      toggleTheme: () => {},
    };
  }
  return ctx;
}
