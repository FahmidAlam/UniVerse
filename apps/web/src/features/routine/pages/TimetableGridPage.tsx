import { ArrowRight, ClockCounterClockwise, ListChecks } from "@phosphor-icons/react";
import { Link } from "react-router-dom";
import { AdminPageHeader } from "@/features/admin/components/AdminPageHeader";
import { AcademicTimetableMatrix } from "@/features/routine/components/AcademicTimetableMatrix";

export function TimetableGridPage() {
  return (
    <div className="space-y-4">
      <AdminPageHeader
        title="Operational Routine Matrix"
        subtitle="Full-canvas 2D schedule viewer and print layout across Section, Faculty, and Room lenses with midday break boundaries and Friday Jummah protections."
        noPrint
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to="/admin/routine?tab=manage"
              className="btn-secondary !h-[36px] !text-[12.5px] no-underline"
            >
              <ListChecks size={14} aria-hidden="true" />
              <span>Manage Published</span>
            </Link>
            <Link
              to="/admin/routine?tab=archive"
              className="btn-secondary !h-[36px] !text-[12.5px] no-underline"
            >
              <ClockCounterClockwise size={14} aria-hidden="true" />
              <span>Archive</span>
            </Link>
            <Link
              to="/admin/routine?tab=generate"
              className="btn-primary !h-[36px] !px-3.5 !text-[12.5px] no-underline"
            >
              <span>Generate Routine</span>
              <ArrowRight size={14} aria-hidden="true" />
            </Link>
          </div>
        }
      />

      <AcademicTimetableMatrix />
    </div>
  );
}
