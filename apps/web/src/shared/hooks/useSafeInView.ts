import { useEffect, useState, type RefObject } from "react";

/**
 * Viewport visibility hook using IntersectionObserver when available,
 * gracefully defaulting to `true` in non-browser/jsdom test environments
 * where IntersectionObserver is not polyfilled.
 */
export function useSafeInView(
  ref: RefObject<HTMLElement | null>,
  options: { once?: boolean; threshold?: number } = {},
): boolean {
  const { once = true, threshold = 0.2 } = options;
  const [inView, setInView] = useState<boolean>(
    () => typeof IntersectionObserver === "undefined",
  );

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    const el = ref.current;
    if (!el) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        if (entry.isIntersecting) {
          setInView(true);
          if (once) observer.disconnect();
        } else if (!once) {
          setInView(false);
        }
      },
      { threshold },
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [once, ref, threshold]);

  return inView;
}
