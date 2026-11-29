import { SignIn } from "@phosphor-icons/react";
import { motion, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { MobileCompanionStrip } from "@/features/auth/components/MobileCompanionStrip";
import { AcademicBentoGrid } from "@/features/onboarding/components/AcademicBentoGrid";
import { AcademicLedgerPreview } from "@/features/onboarding/components/AcademicLedgerPreview";
import { AnnotatedText } from "@/features/onboarding/components/AnnotatedText";
import { ChromaticTextReveal } from "@/features/onboarding/components/ChromaticTextReveal";
import { ConvergenceCanvas } from "@/features/onboarding/components/ConvergenceCanvas";
import { EcosystemTopology } from "@/features/onboarding/components/EcosystemTopology";
import { MetallicHeroButton } from "@/features/onboarding/components/MetallicHeroButton";
import { RelationalNodeField } from "@/features/onboarding/components/RelationalNodeField";
import { TeamColophon } from "@/features/onboarding/components/TeamColophon";
import { BrandWordmark, LedgerMark } from "@/shared/components/LedgerMark";
import { EASE_OUT } from "@/shared/motion/tokens";
import { ThemeSwitcher } from "@/shared/theme/ThemeSwitcher";

const LANDING_NAV_LINKS = [
  { href: "#overview", label: "Overview" },
  { href: "#preview", label: "Live Preview" },
  { href: "#architecture", label: "How It Connects" },
  { href: "#team", label: "Team" },
] as const;

function ScrollReveal({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  const prefersReducedMotion = useReducedMotion() ?? false;

  if (prefersReducedMotion) {
    return <div className={className}>{children}</div>;
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 14 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.12 }}
      transition={{ duration: 0.36, ease: EASE_OUT }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export function LandingPage() {
  return (
    <div className="flex min-h-dvh w-full flex-col bg-[var(--bg-surface)] text-[var(--ink-primary)]">
      {/* Floating Translucent Masthead */}
      <header className="sticky top-0 z-40 border-b border-[var(--border-subtle)] bg-[color-mix(in_oklab,var(--bg-surface)_82%,transparent)] backdrop-blur-[12px]">
        <div className="mx-auto flex h-[56px] max-w-[1200px] items-center justify-between gap-2.5 px-4 sm:h-[60px] sm:gap-4 sm:px-6 lg:px-8">
          <Link
            to="/"
            className="flex min-w-0 shrink-0 items-center gap-2 text-[var(--ink-hero)] no-underline"
          >
            <LedgerMark size={24} />
            <BrandWordmark />
          </Link>

          <nav
            aria-label="Landing sections"
            className="hidden items-center gap-6 min-[820px]:flex"
          >
            {LANDING_NAV_LINKS.map((item) => (
              <a
                key={item.href}
                href={item.href}
                className="text-[13px] font-medium text-[var(--ink-secondary)] no-underline transition-colors hover:text-[var(--ink-primary)] whitespace-nowrap"
              >
                {item.label}
              </a>
            ))}
          </nav>

          <div className="flex shrink-0 items-center gap-2 sm:gap-2.5">
            <ThemeSwitcher variant="glass-segmented" />
            <Link
              to="/login"
              className="btn-primary !h-[34px] !px-3 !text-[12.5px] no-underline sm:!h-[36px] sm:!px-4 sm:!text-[13px]"
            >
              <SignIn size={15} aria-hidden="true" />
              <span>Admin Sign In</span>
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {/* Act I — Opening Hero & Convergence Canvas */}
        <section
          id="overview"
          aria-labelledby="hero-heading"
          className="relative overflow-hidden border-b border-[var(--border-subtle)]"
        >
          <RelationalNodeField />
          <div className="relative z-10 mx-auto max-w-[1200px] px-4 py-[56px] sm:px-6 md:py-[88px] lg:px-8 lg:py-[104px]">
            <div className="grid grid-cols-1 items-center gap-8 lg:grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)] lg:gap-10">
              {/* Left Column (~52%) */}
              <div className="flex flex-col gap-5">
                <p className="text-[13px] font-medium text-[var(--ink-secondary)]">
                  Leading University, Sylhet · Dept. of CSE
                </p>

                <h1
                  id="hero-heading"
                  className="font-serif-editorial text-[clamp(2rem,3.6vw,2.85rem)] font-semibold leading-[1.10] tracking-[-0.025em] text-[var(--ink-hero)]"
                >
                  Coordinate every <ChromaticTextReveal /> without timetable
                  conflicts
                </h1>

                <p className="max-w-[52ch] text-[16px] leading-[1.62] text-[var(--ink-secondary)]">
                  Bring scattered course sheets, instructor availability,
                  classrooms, and campus prayer windows together into one
                  balanced departmental routine.
                </p>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <MetallicHeroButton
                    to="/login"
                    icon={<SignIn size={16} />}
                  >
                    Open Admin Console
                  </MetallicHeroButton>
                  <a
                    href="#preview"
                    className="btn-secondary !h-[42px] !px-4 !text-[13.5px] no-underline"
                  >
                    Try Live Schedule Preview
                  </a>
                </div>
              </div>

              {/* Right Column (~48%) */}
              <div className="min-w-0">
                <ConvergenceCanvas />
              </div>
            </div>
          </div>
        </section>

        {/* Act II — Interactive Live Routine Specimen */}
        <section
          id="preview"
          aria-labelledby="preview-heading"
          className="mx-auto max-w-[1200px] px-4 py-[56px] sm:px-6 md:py-[88px] lg:px-8"
        >
          <ScrollReveal>
            <div className="mb-7 max-w-[64ch]">
              <h2
                id="preview-heading"
                className="font-serif-editorial text-[clamp(1.6rem,2.7vw,2.15rem)] font-semibold leading-[1.16] tracking-[-0.02em] text-[var(--ink-hero)]"
              >
                Inspect departmental schedule constraints{" "}
                <AnnotatedText variant="underline">
                  before publishing
                </AnnotatedText>
              </h2>
              <p className="mt-2.5 text-[15px] leading-[1.6] text-[var(--ink-secondary)]">
                Switch between Section, Faculty, and Room lenses or toggle
                institutional rules directly inside this interactive specimen.
              </p>
            </div>

            <div id="specimen" className="min-w-0">
              <AcademicLedgerPreview />
            </div>
          </ScrollReveal>
        </section>

        {/* Act III — Connected Ecosystem Architecture */}
        <section
          id="architecture"
          aria-labelledby="architecture-heading"
          className="border-t border-[var(--border-subtle)] bg-[color-mix(in_oklab,var(--bg-canvas)_45%,transparent)]"
        >
          <div className="mx-auto max-w-[1200px] px-4 py-[56px] sm:px-6 md:py-[88px] lg:px-8">
            <ScrollReveal>
              <div className="mb-7 max-w-[64ch]">
                <h2
                  id="architecture-heading"
                  className="font-serif-editorial text-[clamp(1.6rem,2.7vw,2.15rem)] font-semibold leading-[1.16] tracking-[-0.02em] text-[var(--ink-hero)]"
                >
                  From departmental inputs to every campus screen
                </h2>
                <p className="mt-2.5 text-[15px] leading-[1.6] text-[var(--ink-secondary)]">
                  Explore how Course Distributions, departmental scheduling rules,
                  and Room Pools feed the automated timetable engine and
                  synchronize published schedules across web and mobile.
                </p>
              </div>

              <EcosystemTopology />
            </ScrollReveal>
          </div>
        </section>

        {/* Act IV — Verified Capabilities Academic Bento */}
        <section
          id="workflow"
          aria-labelledby="workflow-heading"
          className="border-t border-[var(--border-subtle)]"
        >
          <div className="mx-auto max-w-[1200px] px-4 py-[56px] sm:px-6 md:py-[88px] lg:px-8">
            <ScrollReveal>
              <div className="mb-7 max-w-[64ch]">
                <h2
                  id="workflow-heading"
                  className="font-serif-editorial text-[clamp(1.6rem,2.7vw,2.15rem)] font-semibold leading-[1.16] tracking-[-0.02em] text-[var(--ink-hero)]"
                >
                  Built around Routine Committee verification gates
                </h2>
                <p className="mt-2.5 text-[15px] leading-[1.6] text-[var(--ink-secondary)]">
                  Every capability below reflects verified production behavior
                  across the admin portal, preflight scanners, and archival
                  storage.
                </p>
              </div>

              <AcademicBentoGrid />
            </ScrollReveal>
          </div>
        </section>

        {/* Act V — Editorial Team & Advisor Colophon */}
        <section
          id="team"
          aria-labelledby="team-heading"
          className="border-t border-[var(--border-subtle)]"
        >
          <div className="mx-auto max-w-[1200px] px-4 py-[56px] sm:px-6 md:py-[88px] lg:px-8">
            <ScrollReveal>
              <div className="mb-7 max-w-[64ch]">
                <h2
                  id="team-heading"
                  className="font-serif-editorial text-[clamp(1.6rem,2.7vw,2.15rem)] font-semibold leading-[1.16] tracking-[-0.02em] text-[var(--ink-hero)]"
                >
                  Project Team &amp; Faculty Advisor
                </h2>
                <p className="mt-2.5 text-[15px] leading-[1.6] text-[var(--ink-secondary)]">
                  Designed and engineered for the Department of Computer Science
                  &amp; Engineering at Leading University, Sylhet.
                </p>
              </div>

              <TeamColophon />
            </ScrollReveal>
          </div>
        </section>
      </main>

      {/* Recessed Institutional Footer */}
      <footer className="border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] py-[52px]">
        <div className="mx-auto flex max-w-[1200px] flex-col gap-6 px-4 sm:px-6 lg:px-8">
          <MobileCompanionStrip />

          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[var(--border-subtle)] pt-5 text-[12.5px] text-[var(--ink-secondary)]">
            <div className="flex items-center gap-2.5">
              <LedgerMark size={20} />
              <span>
                UniVerse · Leading University, Sylhet · Department of Computer
                Science &amp; Engineering
              </span>
            </div>
            <Link
              to="/login"
              className="font-medium text-[var(--accent-brand)] no-underline hover:underline"
            >
              Admin Sign In
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
