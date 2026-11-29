import { cn } from "@/lib/utils";

interface LedgerMarkProps {
  size?: number;
  className?: string;
}

/**
 * Architectural U-Bridge emblem for UniVerse Web.
 * Two structured vertical pillars sweep into an open U separated by 1.25px
 * structural seams from a central X-Azure base keystone and upper sync node.
 */
export function LedgerMark({ size = 28, className }: LedgerMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={cn("shrink-0 text-[var(--ink-hero)]", className)}
    >
      <path
        d="M4.75 5.5C4.75 4.67157 5.42157 4 6.25 4H9.5C10.3284 4 11 4.67157 11 5.5V19.25C11 20.6307 11.75 21.75 12.25 21.75V28H12C8 28 4.75 24.75 4.75 20.75V5.5Z"
        fill="currentColor"
      />
      <path
        d="M27.25 5.5C27.25 4.67157 26.5784 4 25.75 4H22.5C21.6716 4 21 4.67157 21 5.5V19.25C21 20.6307 20.25 21.75 19.75 21.75V28H20C24 28 27.25 24.75 27.25 20.75V5.5Z"
        fill="currentColor"
      />
      <rect
        x="13.5"
        y="10.25"
        width="5"
        height="5.5"
        rx="1.4"
        fill="var(--accent-brand, #1D9BF0)"
      />
      <rect
        x="13.5"
        y="21.75"
        width="5"
        height="6.25"
        rx="1.25"
        fill="var(--accent-brand, #1D9BF0)"
      />
    </svg>
  );
}

/**
 * Composable standalone UniVerse wordmark (kept decoupled from institution subtitle).
 */
export function BrandWordmark({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "font-sans text-[17px] font-semibold tracking-[-0.025em] text-[var(--ink-hero)] whitespace-nowrap",
        className,
      )}
    >
      UniVerse
    </span>
  );
}
