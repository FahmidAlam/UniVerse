import {
  InkPortraitEntry,
  type InkBustVariant,
} from "@/features/onboarding/components/InkPortraitEntry";
import {
  TEAM_ATTRIBUTION,
  type TeamBustVariant,
} from "@/features/onboarding/data/teamAttribution";
import { cn } from "@/lib/utils";

function mapBustVariant(variant: TeamBustVariant): InkBustVariant {
  switch (variant) {
    case "lead":
      return "lead";
    case "advisor":
      return "advisor";
    case "member-a":
    case "member-b":
      return "contributor";
  }
}

/**
 * Act V Basedash-style Borderless Monochrome Ink-Engraved Team & Advisor Colophon.
 * Floats directly on the canvas (zero outer card boxes, zero drop shadows) in a
 * spacious 2x2 hairline-divided ledger driven strictly by `teamAttribution.ts`.
 */
export function TeamColophon({ className }: { className?: string }) {
  const hasPlaceholders = TEAM_ATTRIBUTION.some((member) => member.isPlaceholder);

  return (
    <div data-testid="team-colophon" className={cn("space-y-4", className)}>
      <div className="grid grid-cols-1 divide-y divide-[var(--border-subtle)] border-t border-b border-[var(--border-subtle)] md:grid-cols-2 md:divide-y-0">
        {TEAM_ATTRIBUTION.map((member, index) => {
          const href = member.email
            ? `mailto:${member.email}`
            : member.academicUrl ?? member.githubUrl ?? member.linkedinUrl;
          const linkLabel = member.email
            ? member.email
            : member.academicUrl
              ? "Faculty profile"
              : member.githubUrl
                ? "GitHub"
                : member.linkedinUrl
                  ? "LinkedIn"
                  : undefined;

          return (
            <div
              key={member.id}
              className={cn(
                "px-1 md:px-7",
                index % 2 === 0
                  ? "md:pl-0"
                  : "md:border-l md:border-[var(--border-subtle)] md:pr-0",
                index >= 2 && "md:border-t md:border-[var(--border-subtle)]",
              )}
            >
              <InkPortraitEntry
                name={member.name}
                role={member.role}
                affiliation={member.affiliation}
                statement={member.statement}
                photoUrl={member.photoUrl}
                darkPhotoUrl={member.darkPhotoUrl}
                inkPolarity={member.inkPolarity}
                isPlaceholder={member.isPlaceholder}
                variant={mapBustVariant(member.bustVariant)}
                href={href}
                linkLabel={linkLabel}
              />
            </div>
          );
        })}
      </div>

      {hasPlaceholders && (
        <p className="font-mono-tabular text-[11.5px] text-[var(--ink-muted)]">
          Editorial note: architectural stipple portraits and slot placeholders above await final team &amp; faculty advisor portrait handoff.
        </p>
      )}
    </div>
  );
}
