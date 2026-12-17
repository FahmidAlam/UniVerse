# Course Assignments: Consolidation Report

Date: 17 December 2026.

**Result.** Who teaches which course in which section is now stored in one place, called **Course Assignments**. File import and in-app editing change the same rows. The separate eligibility step no longer affects anything. The work is in the working tree only: nothing is committed or deployed, and the database migration has not been applied to Staging or Production.

Teachers are not named here, because this repository is public.

## Update, 18 December 2026

This section replaces anything below that says otherwise.

- **One place to edit each thing.** Batches and semester numbers: Batches & Sections. Title, credit, type, room rule and an exception to the classes per week: Courses. Teacher details: Faculty. Who teaches: Course Assignments, where the teacher is the only field a row lets you change. Slots, break and normal classes per week: Settings. Solver rules: Committee Rules, which replaces the five-stage Workbench.
- **Eligibility is removed**, not only retired. `20261218000000_drop_course_eligibility.sql` drops the table. Run it after the new website is deployed, because the website online now still reads it.
- **Classes per week** no longer come from the workbook's class-count columns, whose formulas contradict the committee. They come from a small table in Settings, or from the course.
- **Teachers still to be appointed** (`N1`, `N2`, `N3`) are separate people with adjunct rules. Appointing someone changes the assignments and the published routine in one step.
- **Special courses** (ACM) never go to the solver and count in nothing until someone places them.
- **Friday:** 2 or 3 classes on one side of Jummah, then 4, then 5 only when nothing else works, 6 or 7 never (`CAL-07`).
- **SUST rules** apply to the two SUST guests only.
- **Room size is optional** and off by default.
- **New migrations** `20261217000000` and `20261218000000` are rehearsed on a local database only. Nothing is applied to Staging or Production.

**New full routine from the clean data**, one core, 449 s including the optional polishing:

| Check, recounted by a separate script | Result |
| :--- | :--- |
| Classes placed | 907 of 907. Needed by type: theory 602, computer labs 255, ECL-1 38, Physics 12 |
| Teacher, room or section clashes; booked slots; days off | 0 |
| Classes online; days with a single class | 0 |
| Friday | 28 sections have class: 9 with 2, 18 with 3, 1 with 4, none with more |
| SUST guests | Only in their fixed slots |
| Excel export | Downloaded without error |

On some days an adjunct teaches every second slot. The rule limits each single wait, not the number of waits, so this is allowed.

## A. Initial audit findings

**What eligibility did.** The table `timetable_course_eligibility` stored one row per teacher and course: allowed or blocked, a priority, and optionally preferred or required sections. The old page could create these rows one by one, in bulk, or from the uploaded distribution. The engine read them before solving and stopped with a conflict when the distribution named a teacher the list did not allow.

**How it conflicted with the distribution**

- The distribution already names the teacher of every section. The engine never chooses teachers, so the list could only repeat the distribution or contradict it.
- After a new distribution, rows made from the old one stayed behind as "required" and blocked correct assignments.
- "Eligible" was read as "assigned" in places. A teacher's course count on the Faculty page came from permissions and the course catalog, not from sections taught.

**What was useful.** The check that a teacher, course and section exist, and the saved copy of the uploaded matrix. Both were kept and moved to Course Assignments.

**What caused duplication.** Four places could hold the same fact:

| Place | State found on Production |
| :--- | :--- |
| `timetable_distribution_boards.rows` (the uploaded matrix) | 1 matrix, 491 rows. The only one with sections |
| `timetable_course_eligibility` | 213 rows, no reliable section |
| `timetable_faculty.courses` | Empty for all 136 teachers |
| A browser-only draft in Routine Operations | Never saved to the database |

**Department.** `timetable_faculty.dept` mixed two meanings: plain values such as `CSE`, and values such as `MATH, SUST` that name a degree department and its university. 16 teachers had none.

## B. Final architecture

**Authoritative records**

| Fact | Table |
| :--- | :--- |
| Who teaches which course in which section | `timetable_distribution_boards.rows` |
| Teachers, type, department | `timetable_faculty` |
| Courses, credits | `catalog_courses` |
| Batches and sections | `section_policies` |
| Semester | `timetable_settings.semester_label` |

An assignment is identified by semester, course, batch, section and teacher. One matrix is saved at a time, for one semester. Course titles and credits inside a row are a copy from the workbook or the catalog at the time of the change.

**Services** (in `apps/web/src/features/admin/services/`)

- `courseAssignments.ts`: every rule for counting, checking and changing assignments. The page, Faculty, dashboard and Generate all use it.
- `courseAssignmentsService.ts`: reading and saving. A save based on an older version is refused, so two admins cannot overwrite each other.
- `assignmentImport.ts`: reads the workbook.

**API.** No endpoint changed its address or required fields. Supabase is read and written directly by the web app. The engine's `/api/timetable/check` and `/generate` still take the distribution file and the configuration. An `eligibility` value sent by an older client is ignored.

**Data flow**

1. The admin imports a file, or adds, changes or removes a row in the page.
2. Import shows what would be added, changed and removed, and lists unclear rows. Nothing is guessed.
3. Both save to the same matrix.
4. The Faculty page, the dashboard, the Ready check and Generate read that matrix.
5. The engine places exactly those assignments. A section without a teacher stays pending (`CRS-06`).

A file uploaded on the Generate page is saved to Course Assignments first.

**Rules.** `CRS-05` is now "Course Assignments" and `CRS-06` is "Sections Without a Teacher". Their IDs did not change.

## C. Legacy eligibility resolution

| Item | Decision | Why |
| :--- | :--- | :--- |
| Table `timetable_course_eligibility` and its rows | Dropped by `20261218000000_drop_course_eligibility.sql`, after the new website is deployed | The owner asked for its complete removal |
| Its rows as assignments | Not converted | They say who **may** teach, without a reliable section. Converting them would invent assignments |
| Old page, its service and the browser-only draft | Removed | Replaced by Course Assignments |
| Engine checks, solver limits and the "ineligible" counter | Removed | They could block a correct assignment. The publish check now has 19 counters instead of 20 |
| Old addresses `/admin/timetable/course-eligibility`, `/eligibility`, `/admin/routine?tab=distribution` | Redirect to Course Assignments | Saved links keep working |
| Legacy rule name `COURSE_ELIGIBILITY` | Still resolves to `CRS-05` | Old routine reports stay readable |
| Flutter eligibility class | Removed | Nothing used it |
| Old seed files with the Summer 2025 teachers and the first Spring 2027 matrix | Removed | They would have brought old teachers back |

## D. Faculty and department changes

- **Department** means where the teacher works now. It has its own field, `employment_dept`. Degree, degree department and institution are separate fields.
- The old `dept` value is kept unchanged. Values such as `MATH, SUST` are copied to the education fields only. Plain values such as `CSE` are not copied anywhere, because they do not say which meaning they have.
- The values file sets the employment department of all 91 current teachers, as confirmed on 17 December 2026: everyone on the committee's Teacher list is CSE (one exception, confirmed as EEE). For the others, the workbook's Conducting Department column decides: blank is CSE, `EEE` is EEE, `MATH` is mathematics, and `GED` is any other department. `GED` is shown as written, because the workbook does not name the exact department.
- Teachers left over from older test distributions are removed by a separate cleanup file (section E). Seven teachers named by the committee but without a class this semester are kept as inactive.
- **Section Assignments** replaces the course count. It counts each course in each section once. The same number heads the read-only list in the teacher's details. A joint row such as `B+C` is one class group, so it counts once.
- The list is read-only there and links to Course Assignments. All other teacher fields can still be edited.
- **Adjunct day limits** use the same count. The limits did not change: 2 assignments in 2 days, 3 in 3, 4 in 4, 5 or more in 5.

## E. Database and migration results

| File | Purpose |
| :--- | :--- |
| `supabase/migrations/20261217000000_routine_committee_rules.sql` | Adds the department and education fields, marks the old table retired, and limits Course Assignments to admins |
| `supabase/reconciliation/rollback_20261217000000_routine_committee_rules.sql` | Rollback |
| `supabase/tests/routine_committee_rules_verification.sql` | Checks, including attempts by a visitor, a student and a teacher to read or change assignments |
| `supabase/seed/private/clean_start_spring_2027_part_*.sql` | **Deletes data.** Replaces all semester data and publishes the new routine. Kept out of Git because it names staff |

**A gap closed here:** the earlier migration `20261205000000` let anyone with the public key read the matrix, which names staff and their load. After this migration only admins can. The rollback leaves it closed.

**Verified:** on a local PostgreSQL 18 database holding the tables involved. The migration and the values file each ran twice without harm, and the rollback and re-apply worked. The cleanup was rehearsed on a copy of the live faculty list: it deleted 44 teachers, kept the 2 that the published routine still uses, deleted those on a second run after a new routine, and stopped without changes when a user account was linked. With the old open rule put back, the check failed as it should.

**Not verified:** Staging and Production. Neither was changed. Production was only read.

Until the migration is applied, the web app keeps working: Department shows **Not recorded** and its fields are locked.

## F. Regression results

All of this ran on 17 December 2026 on one PC.

| Suite | Result |
| :--- | :--- |
| Web unit and integration tests | 429 passed |
| Web browser tests (Playwright) | 14 passed |
| Web typecheck and production build | Passed |
| Engine tests | Full suite: 462 passed, 4 skipped, 2 failed. Both failures expected the old behaviour. After correcting them, their files and the related ones passed (101 tests); the full suite was not repeated |
| Database checks on local PostgreSQL 18 | Passed |
| `flutter analyze` | No issues |

**A real routine with the new counting.** The updated Spring 2027 workbook gave a complete routine in 290 s on one core: 907 of 907 classes, no violations, Excel export correct. A separate recount found no clash, no teacher over 5 days, and all 29 adjuncts in the routine within their limit.

**Where the acceptance points are tested**

| Area | Main tests |
| :--- | :--- |
| One list for import and editing, no duplicates, nothing inferred | `courseAssignmentsPage.test.tsx`, `distributionBoardParsing.test.ts` |
| Real teachers, courses and sections; inactive teachers | `courseAssignmentsPage.test.tsx`, `courseAssignments.test.ts` |
| Department and education | `courseAssignmentsPage.test.tsx`, database verification script |
| Faculty count equals the list | `courseAssignmentsPage.test.tsx`, `courseAssignments.test.ts` |
| Adjunct counting and limits; old eligibility values ignored | `engine/tests/test_course_assignments.py`, `test_r1_r16_solver_rules.py` |
| Old addresses, Generate, publishing | `schedulingHealthAndAssignmentsRouting.test.tsx`, `tests/e2e/phase3.spec.ts`, `cohesion.spec.ts` |

The pages were also looked at in light, dark and 390 px width.

## G. Remaining limitations

**Implemented and verified locally:** everything in sections B to D.

**Implemented, not fully verified**

- The pages with live data. They were checked with sample data and the real Spring 2027 workbook.
- The migration on a hosted database.

**Blocked by incomplete source data**

- Two workbook rows have no batch, so they are listed for review and not counted.

**Legacy information needing a manual look**

- The old `dept` values. They are kept unchanged and shown only as a hint when editing a teacher.

**Not implemented**

- Keeping several semesters' matrices side by side. The app holds one. Earlier published routines stay in the archive.
- The Scheduling Workbench still works on its own uploaded revisions, for audit. It does not read Course Assignments.
- Title and credit in a row do not change by themselves when the catalog changes later.
