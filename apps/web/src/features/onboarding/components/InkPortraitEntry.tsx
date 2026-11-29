import { ArrowRight, EnvelopeSimple } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import { useTheme } from "@/shared/theme/ThemeProvider";

export type InkBustVariant = "lead" | "contributor" | "advisor";

export type InkPolarity =
  | "dark-ink"
  | "light-ink"
  | "dark-on-light"
  | "light-on-dark";

export interface InkPortraitEntryProps {
  name: string;
  role: string;
  affiliation: string;
  statement: string;
  photoUrl?: string;
  darkPhotoUrl?: string;
  inkPolarity?: InkPolarity;
  isPlaceholder?: boolean;
  variant?: InkBustVariant;
  href?: string;
  linkLabel?: string;
  className?: string;
}

/**
 * Custom monochrome crosshatch/stipple architectural silhouette SVG bust
 * used strictly while real team/advisor hedcut portraits are pending.
 * Uses `currentColor` so it renders charcoal ink on Light and white ink on Dark.
 */
function StippleArchitectBust({ variant }: { variant: InkBustVariant }) {
  return (
    <svg
      data-testid="ink-placeholder-bust"
      viewBox="0 0 88 88"
      fill="none"
      aria-hidden="true"
      className="h-full w-full text-[var(--ink-primary)]"
    >
      {/* Fine engraving horizon lines */}
      <g stroke="currentColor" strokeOpacity="0.16" strokeWidth="0.75">
        <line x1="12" y1="22" x2="76" y2="22" />
        <line x1="10" y1="30" x2="78" y2="30" />
        <line x1="10" y1="38" x2="78" y2="38" />
        <line x1="12" y1="46" x2="76" y2="46" />
        <line x1="14" y1="54" x2="74" y2="54" />
        <line x1="10" y1="62" x2="78" y2="62" />
        <line x1="8" y1="70" x2="80" y2="70" />
      </g>

      {/* Architectural shoulder & collar engraving */}
      <path
        d="M14 82C16.5 67.5 28 59.5 44 59.5C60 59.5 71.5 67.5 74 82"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <path
        d="M23 82C25 71.5 33 65.5 44 65.5C55 65.5 63 71.5 65 82"
        stroke="currentColor"
        strokeOpacity="0.48"
        strokeWidth="1"
        strokeDasharray="2 2.5"
      />

      {/* Head & engraved profile contour */}
      <circle
        cx="44"
        cy="34"
        r="14.5"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <path
        d="M34 32C35.5 25.5 40 23 45.5 23C50.5 23 54.5 26 55.5 31"
        stroke="currentColor"
        strokeOpacity="0.55"
        strokeWidth="1.1"
        strokeLinecap="round"
      />

      {/* Variant-specific subtle academic emblem on lapel/crown */}
      {variant === "lead" && (
        <path
          d="M39 60L44 67L49 60"
          stroke="var(--accent-brand)"
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
      {variant === "contributor" && (
        <path
          d="M36 62H52"
          stroke="var(--accent-brand)"
          strokeWidth="1.4"
          strokeLinecap="round"
        />
      )}
      {variant === "advisor" && (
        <path
          d="M33 21L44 16L55 21L44 25L33 21Z"
          stroke="var(--accent-brand)"
          strokeWidth="1.3"
          strokeLinejoin="round"
        />
      )}

      {/* Stipple dots */}
      <g fill="currentColor" fillOpacity="0.45">
        <circle cx="38" cy="34" r="0.9" />
        <circle cx="44" cy="39" r="0.9" />
        <circle cx="50" cy="34" r="0.9" />
        <circle cx="31" cy="75" r="0.9" />
        <circle cx="57" cy="75" r="0.9" />
        <circle cx="44" cy="77" r="0.9" />
      </g>
    </svg>
  );
}

/**
 * Basedash-inspired borderless monochrome ink-engraved ("Hedcut") portrait entry.
 * Floats directly on the canvas with zero outer card box or drop shadow, adapting
 * cleanly across Crisp Daylight Light and X-Grade Carbon Obsidian Dark modes.
 */
export function InkPortraitEntry({
  name,
  role,
  affiliation,
  statement,
  photoUrl,
  darkPhotoUrl,
  inkPolarity = "dark-ink",
  isPlaceholder = false,
  variant = "contributor",
  href,
  linkLabel = "Profile",
  className,
}: InkPortraitEntryProps) {
  const { resolvedTheme } = useTheme();
  const isDarkWithNativeAsset = resolvedTheme === "dark" && Boolean(darkPhotoUrl);
  const activePhotoUrl = isDarkWithNativeAsset ? darkPhotoUrl : photoUrl;
  const activePolarity: InkPolarity = isDarkWithNativeAsset
    ? "light-on-dark"
    : inkPolarity;

  const isDistinguishedRole = variant === "lead" || variant === "advisor";

  return (
    <article
      data-testid="ink-portrait-entry"
      data-placeholder={isPlaceholder ? "true" : "false"}
      data-ink-polarity={activePolarity}
      className={cn(
        "group flex items-start gap-5 py-6 sm:gap-6 md:py-7",
        className,
      )}
    >
      {/* Left: Borderless Engraved Ink Bust (96px–104px, transparent ground) */}
      <div className="relative h-[96px] w-[96px] shrink-0 overflow-visible sm:h-[104px] sm:w-[104px]">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -inset-2.5 rounded-full opacity-0 transition-opacity duration-300 group-hover:opacity-100 motion-reduce:transition-none"
          style={{
            background:
              "radial-gradient(circle, color-mix(in oklab, var(--accent-brand) 14%, transparent) 0%, transparent 72%)",
          }}
        />
        {activePhotoUrl ? (
          <img
            src={activePhotoUrl}
            alt={`${name} — ${role}`}
            data-ink-polarity={activePolarity}
            className="relative z-10 h-full w-full object-contain transition-transform duration-300 group-hover:scale-[1.03] motion-reduce:transition-none motion-reduce:group-hover:scale-100"
          />
        ) : (
          <div className="relative z-10 h-full w-full transition-transform duration-300 group-hover:scale-[1.03] motion-reduce:transition-none motion-reduce:group-hover:scale-100">
            <StippleArchitectBust variant={variant} />
          </div>
        )}
      </div>

      {/* Right: Person-First Editorial Hierarchy */}
      <div className="min-w-0 flex-1 space-y-2">
        {/* Row 1: Name + crisp role pill */}
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <h3 className="font-serif-editorial m-0 text-[20px] font-semibold leading-[1.2] tracking-[-0.015em] text-[var(--ink-hero)] sm:text-[21px]">
            {name}
          </h3>
          <span
            className={cn(
              "inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tracking-[0.015em]",
              isDistinguishedRole
                ? "border-[color-mix(in_oklab,var(--accent-brand)_28%,var(--border-subtle))] bg-[color-mix(in_oklab,var(--accent-brand)_10%,var(--bg-surface))] text-[var(--accent-brand)]"
                : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--ink-secondary)]",
            )}
          >
            {role}
          </span>
        </div>

        {/* Row 2: Quiet affiliation */}
        <p className="m-0 text-[12.5px] font-medium leading-[1.4] text-[var(--ink-muted)]">
          {affiliation}
        </p>

        {/* Row 3: Concise contribution statement */}
        <p className="m-0 max-w-[46ch] text-[14px] leading-[1.55] text-[var(--ink-secondary)]">
          {statement}
        </p>

        {/* Row 4: Contact / profile link */}
        {href ? (
          <div className="pt-0.5">
            <a
              href={href}
              target={href.startsWith("http") ? "_blank" : undefined}
              rel={href.startsWith("http") ? "noopener noreferrer" : undefined}
              className="inline-flex items-center gap-1.5 font-mono-tabular text-[12px] font-medium text-[var(--accent-brand)] no-underline transition-colors hover:text-[var(--accent-brand-hover)]"
            >
              <EnvelopeSimple size={13} aria-hidden="true" className="shrink-0" />
              <span>{linkLabel}</span>
              <ArrowRight
                size={12}
                aria-hidden="true"
                className="transition-transform duration-200 group-hover:translate-x-0.5 motion-reduce:transition-none"
              />
            </a>
          </div>
        ) : isPlaceholder ? (
          <span className="inline-block font-mono-tabular text-[11px] text-[var(--ink-muted)]">
            Portrait pending
          </span>
        ) : null}
      </div>
    </article>
  );
}
