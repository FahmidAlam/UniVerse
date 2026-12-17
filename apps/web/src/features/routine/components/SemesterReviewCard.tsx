import { ArrowRight } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { fetchSectionPolicies } from "@/features/admin/services/batchesService";
import { fetchDistributionBoardSnapshot } from "@/features/admin/services/courseAssignmentsService";
import { fetchFaculty } from "@/features/admin/services/facultyService";
import {
  fetchSemesterReview,
  keepSemesterItems,
  pendingSemesterItems,
  type SemesterItemId,
} from "@/features/admin/services/semesterReviewService";
import { fetchTimetableSettings } from "@/features/admin/services/settingsService";
import { useCommitteeRulesSchema } from "@/services/committeeRulesSchema";

/**
 * After the semester changes, lists every saved value that still comes from the
 * previous one. Nothing is carried over unnoticed; nothing is deleted either.
 */
export function SemesterReviewCard({ isDevPreview }: { isDevPreview: boolean }) {
  const queryClient = useQueryClient();
  const live = useCommitteeRulesSchema(isDevPreview) === true;
  const settings = useQuery({
    queryKey: ["admin-timetable-settings", isDevPreview],
    queryFn: () => fetchTimetableSettings(isDevPreview),
    retry: false,
  }).data;
  const board = useQuery({
    queryKey: ["admin-distribution-board", isDevPreview],
    queryFn: () => fetchDistributionBoardSnapshot(isDevPreview),
    retry: false,
  }).data;
  const faculty = useQuery({
    queryKey: ["admin-timetable-faculty", isDevPreview],
    queryFn: () => fetchFaculty(isDevPreview),
    retry: false,
  }).data;
  const sections = useQuery({
    queryKey: ["admin-section-policies", isDevPreview],
    queryFn: () => fetchSectionPolicies(isDevPreview),
    retry: false,
  }).data;
  const reviewKey = ["admin-semester-review", isDevPreview];
  const review = useQuery({
    queryKey: reviewKey,
    queryFn: () => fetchSemesterReview(isDevPreview),
    enabled: live,
    retry: false,
  }).data;

  const semester = settings?.semester_label?.trim() ?? "";
  const keep = useMutation({
    mutationFn: (ids: SemesterItemId[]) =>
      keepSemesterItems(semester, ids, isDevPreview),
    onSuccess: (next) => queryClient.setQueryData(reviewKey, next),
    onError: (err) =>
      toast.error("Could not save your choice", {
        description: err instanceof Error ? err.message : undefined,
      }),
  });

  if (!live || !review || !sections || !faculty || board === undefined) return null;
  const items = pendingSemesterItems({
    semester,
    review,
    board,
    sections: sections.sections,
    faculty,
  });
  if (items.length === 0) return null;

  return (
    <section
      aria-label="New semester check"
      data-testid="semester-review-card"
      className="ledger-card overflow-hidden"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
        <div className="max-w-[72ch]">
          <h3 className="text-[13.5px] font-semibold text-[var(--ink-primary)]">
            {`Does this still apply to ${semester}?`}
          </h3>
          <p className="text-[12px] leading-[1.5] text-[var(--ink-secondary)]">
            These values were saved earlier. Update what changed, then choose Keep.
          </p>
        </div>
        {items.length > 1 && (
          <Button
            variant="secondary"
            size="sm"
            disabled={keep.isPending}
            onClick={() => keep.mutate(items.map((i) => i.id))}
          >
            Keep All
          </Button>
        )}
      </div>
      <ul className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
        {items.map((item) => (
          <li
            key={item.id}
            className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5"
          >
            <div className="min-w-0 max-w-[78ch]">
              <p className="text-[12.5px] font-medium text-[var(--ink-primary)]">
                {item.title}
              </p>
              <p className="text-[12px] leading-[1.5] text-[var(--ink-secondary)]">
                {item.value}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Link
                to={item.to}
                className="inline-flex h-8 items-center gap-1.5 rounded-[var(--r-control)] px-2.5 text-[12px] font-medium text-[var(--ink-secondary)] no-underline hover:bg-[var(--surface-hover)] hover:text-[var(--ink-primary)]"
              >
                <span>Update</span>
                <ArrowRight size={13} aria-hidden="true" />
              </Link>
              <Button
                variant="secondary"
                size="sm"
                disabled={keep.isPending}
                onClick={() => keep.mutate([item.id])}
                aria-label={`Keep ${item.title.toLowerCase()}`}
              >
                Keep
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
