import {
  Archive,
  Printer,
  ShieldCheck,
  Table,
  UsersThree,
} from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { BentoGauge } from "@/components/ui/BentoGauge";
import { RollingNumber } from "@/components/ui/RollingNumber";
import { BentoChecklist } from "@/features/onboarding/components/BentoChecklist";
import { MagicCard } from "@/features/onboarding/components/MagicCard";
import { cn } from "@/lib/utils";

type HazeTone = "brand" | "lab" | "joint";

function BentoLight({ tone = "brand" }: { tone?: HazeTone }) {
  const token =
    tone === "lab"
      ? "var(--sem-lab-bar)"
      : tone === "joint"
        ? "var(--sem-joint-bar)"
        : "var(--accent-brand)";
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 top-0 h-[84px] rounded-t-xl"
      style={{
        background: `radial-gradient(80% 100% at 50% 0%, color-mix(in oklab, ${token} 12%, transparent), transparent 72%)`,
      }}
    />
  );
}

function BentoCard({
  tone = "brand",
  className,
  children,
}: {
  tone?: HazeTone;
  className?: string;
  children: ReactNode;
}) {
  return (
    <MagicCard className={cn("flex flex-col overflow-hidden p-5", className)}>
      <BentoLight tone={tone} />
      <div className="relative z-10 flex h-full flex-col">{children}</div>
    </MagicCard>
  );
}

const VALIDATION_CHECKS = [
  "Zero teacher time clashes",
  "Zero room double-bookings",
  "Friday P4 Jummah window protected",
  "Faculty off-day bounds enforced",
  "Schedule verification checks active",
] as const;

const SYSTEM_COUNTERS = [
  {
    value: 16,
    label: "Committee rules",
    detail: "Departmental scheduling constraints",
  },
  {
    value: 7,
    label: "Day schedule week",
    detail: "Sun–Sat with Friday midday lock",
  },
] as const;

/**
 * Act IV Verified Capabilities Academic Bento strictly reporting live
 * implemented capabilities and factual architecture counts.
 */
export function AcademicBentoGrid({ className }: { className?: string }) {
  return (
    <div
      data-testid="academic-bento-grid"
      className={cn("grid grid-cols-1 gap-4 md:grid-cols-12", className)}
    >
      {/* Card 1 (Wide): 20-Point Validation Gate */}
      <BentoCard tone="lab" className="md:col-span-7">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <ShieldCheck
                size={18}
                className="text-[var(--sem-lab-bar)]"
                aria-hidden="true"
              />
              <h3 className="text-[15px] font-semibold tracking-[-0.015em] text-[var(--ink-primary)]">
                20-Point Validation Gate
              </h3>
            </div>
            <p className="mt-1.5 max-w-[54ch] text-[13px] leading-[1.55] text-[var(--ink-secondary)]">
              Every candidate routine passes a deterministic multi-rule audit before
              administrators can promote or publish it to campus apps.
            </p>
          </div>
          <span className="font-mono-tabular shrink-0 rounded-[var(--r-pill)] border border-[var(--sem-lab-border)] bg-[var(--sem-lab-bg)] px-2 py-0.5 text-[11px] font-medium text-[var(--sem-lab-ink)]">
            20 / 20 gate
          </span>
        </div>

        <BentoChecklist items={VALIDATION_CHECKS} className="mt-4" />
      </BentoCard>

      {/* Card 2: Verified System Specs with Tactile BentoGauge */}
      <BentoCard tone="brand" className="md:col-span-5">
        <div className="flex items-center gap-2">
          <Table
            size={18}
            className="text-[var(--accent-brand)]"
            aria-hidden="true"
          />
          <h3 className="text-[15px] font-semibold tracking-[-0.015em] text-[var(--ink-primary)]">
            Verified System Specs
          </h3>
        </div>
        <p className="mt-1.5 text-[13px] leading-[1.55] text-[var(--ink-secondary)]">
          Fixed structural guarantees modeled directly from Leading University CSE
          Routine Committee policy.
        </p>

        <div className="mt-3 flex justify-center py-1">
          <BentoGauge
            size="md"
            value={20}
            max={20}
            unit="/20"
            label="Validation Checks"
            subCaption="Pre-publish structural audit"
            data-testid="bento-validation-gauge"
          />
        </div>

        <dl className="mt-2 grid grid-cols-2 divide-x divide-[var(--border-subtle)] border-t border-[var(--border-subtle)] pt-3">
          {SYSTEM_COUNTERS.map((spec) => (
            <div key={spec.label} className="px-2.5 first:pl-0 last:pr-0">
              <div className="flex items-baseline justify-between gap-2">
                <dt className="text-[12.5px] font-semibold text-[var(--ink-primary)]">
                  {spec.label}
                </dt>
                <span className="font-mono-tabular text-[20px] font-semibold leading-none tracking-[-0.02em] text-[var(--accent-brand)]">
                  <RollingNumber value={spec.value} />
                </span>
              </div>
              <dd className="m-0 mt-1 text-[11.5px] leading-snug text-[var(--ink-secondary)]">
                {spec.detail}
              </dd>
            </div>
          ))}
        </dl>
      </BentoCard>

      {/* Card 3: Interactive Preflight Guards */}
      <BentoCard tone="joint" className="md:col-span-6">
        <div className="flex items-center gap-2">
          <UsersThree
            size={18}
            className="text-[var(--sem-joint-bar)]"
            aria-hidden="true"
          />
          <h3 className="text-[15px] font-semibold tracking-[-0.015em] text-[var(--ink-primary)]">
            Interactive Preflight Guards
          </h3>
        </div>
        <p className="mt-2 text-[13px] leading-[1.6] text-[var(--ink-secondary)]">
          Before solving begins, workbook scanners detect unregistered or inactive
          faculty acronyms for 1-click roster import and let committee admins
          review or override 3-tier course room-pool classifications.
        </p>
        <div className="mt-auto pt-4">
          <div className="flex flex-wrap gap-2 border-t border-[var(--border-subtle)] pt-3 text-[11.5px] text-[var(--ink-secondary)]">
            <span className="font-mono-tabular rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5">
              Faculty roster preflight
            </span>
            <span className="font-mono-tabular rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5">
              3-tier room-pool review
            </span>
          </div>
        </div>
      </BentoCard>

      {/* Card 4: Versioned Archives & Committee Print */}
      <BentoCard tone="brand" className="md:col-span-6">
        <div className="flex items-center gap-2">
          <Archive
            size={18}
            className="text-[var(--accent-brand)]"
            aria-hidden="true"
          />
          <h3 className="text-[15px] font-semibold tracking-[-0.015em] text-[var(--ink-primary)]">
            Versioned Archives &amp; Committee Print
          </h3>
        </div>
        <p className="mt-2 text-[13px] leading-[1.6] text-[var(--ink-secondary)]">
          Inspect candidate runs inside an interactive 2D timetable matrix, download
          generated Excel workbooks directly from archival storage, roll back
          previous versions, or print official Landscape A4 day sheets.
        </p>
        <div className="mt-auto pt-4">
          <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border-subtle)] pt-3 text-[11.5px] text-[var(--ink-secondary)]">
            <span className="font-mono-tabular inline-flex items-center gap-1 rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5">
              <Printer size={12} aria-hidden="true" />
              Landscape A4 day sheet
            </span>
            <span className="font-mono-tabular rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5">
              Direct .xlsx archive download
            </span>
          </div>
        </div>
      </BentoCard>
    </div>
  );
}
