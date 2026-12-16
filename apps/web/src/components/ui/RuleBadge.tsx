import { Badge, type BadgeProps } from "@/components/ui/Badge";
import {
  committeeReferences,
  formatRuleBadge,
  getRuleForLegacyOrCanonical,
  type CanonicalRule,
} from "@/core/rules/ruleRegistry";
import { cn } from "@/lib/utils";

export interface RuleBadgeProps {
  /** A registry rule, a canonical ID (`FAC-04`) or a legacy ID (`R7`). */
  rule: CanonicalRule | string;
  tone?: BadgeProps["tone"];
  className?: string;
}

/**
 * Canonical rule code shown beside a plain-English title. Old committee
 * references (R7 / D3) stay out of the visible label and live in the tooltip.
 */
export function RuleBadge({ rule, tone, className }: RuleBadgeProps) {
  const resolved =
    typeof rule === "string" ? getRuleForLegacyOrCanonical(rule) : rule;
  const badge = formatRuleBadge(resolved ?? rule);
  const refs = resolved ? committeeReferences(resolved) : [];
  return (
    <Badge
      mono
      tone={tone}
      title={badge.tooltip}
      data-rule-id={badge.code}
      className={cn("px-2 text-[10.5px]", className)}
    >
      {badge.code}
      {refs.length > 0 && (
        <span className="sr-only"> (Ref: {refs.join(" / ")})</span>
      )}
    </Badge>
  );
}
