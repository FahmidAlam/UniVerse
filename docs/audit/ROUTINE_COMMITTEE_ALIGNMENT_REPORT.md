# Routine Committee Rules: Audit and Alignment Report

Date: 17 December 2026. Semester used for examples: Spring 2027.

**Where things stand.** Every rule in the committee documents is now followed by the solver, checked again after solving, and adjustable in the admin pages. The work is in the working tree only: nothing is committed, deployed, or applied to Staging or Production.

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

## A. Documentation inventory

Seven files in `routine committe docs/` were read in full.

| File | What it decides |
| :--- | :--- |
| Fall 2026 Routine Automation Configuration | Rules R1–R9, rooms, booked slots, teacher days off and slots, what the admin pages must show. Titled Fall 2026 but used for Spring 2027. |
| cse_spring_27_class_slot_calculation_2 | How classes per week are counted, weekly room capacity. Its numbers are examples for one semester. |
| adjunt vs contractual | Adjunct day limits; contractual staff are treated like full-time staff. |
| Teacher OFF Day and Slot Information | Days off and strict or booked slots of CSE teachers. |
| Teacher list | Who is adjunct, contractual or full-time. |
| EEE Teacher OFF Day and Booked Slot Form | The same, for EEE teachers. |
| EEE Room and Lab Booked Slot Form | Booked slots of ECL-1, ECL-2 and the Physics lab. |

## B. Implementation audit

"Before" is the state when the audit began. "Now" is the working tree.

| Committee rule | Before | Now | Rule ID |
| :--- | :--- | :--- | :--- |
| Friday: 2 classes before the break; 3 or 4 all before it, or filling the last slots | Missing | Done, with an on/off switch | `CAL-07` |
| Friday off for listed sections, given up in the order 67, 66, 65 | Partly: one fixed weekend rule | Done, any day, any order | `SEC-08` |
| Tri-semester batches finish in 3 days, 4 at most | Missing | Done, for any batch marked tri-semester | `SEC-07` |
| Tri-semester batches stay in their own rooms | Present | Kept. Their theory may also use their own spare labs | `RM-07`, `RM-06` |
| Classes per week set per course | Partly: not for every course | Done | `CRS-08` |
| Machine Learning: 2 classes in a row, one lab beside them, the other lab on another day | Partly | Done, for any double-class theory | `CRS-02`, `CRS-07` |
| 2-credit labs: 2 in a row in one lab, the third on another day | Partly: the pair was allowed, not required | Done | `CRS-01` |
| CSE-2222 in ECL-1 | Missing | Done, as an optional fixed room for any course | `RM-09` |
| Strict green slots | Partly: treated as a wish for some teachers | Done, strict by default, can be changed to preferred | `FAC-05` |
| No class in a booked slot or on a day off | Present | Kept, with no exception for EEE staff | `FAC-01`, `FAC-02`, `RM-05` |
| Adjunct day limits: 2 section assignments in 2 days, 3 in 3, 4 in 4, 5 or more in 5 | Partly: a preference, with looser numbers (3 courses in 3–4 days) | Done, strict by default | `FAC-03` |
| Adjunct with 2 classes: back to back, on one side of the break | Missing | Done | `FAC-10` |
| Contractual staff treated like full-time staff | Wrong: they were exempt from the 2 days off | Done | `FAC-04`, `FAC-08` |
| At least 2 days off a week for every teacher | Wrong: the published routine has two teachers on 7 days and one on 6 | Done | `FAC-09` |
| At least 2 classes on any class day | Partly: only where the solver could reach it | Done, except retake sections with one course | `SEC-04` |
| No online classes; only classes that fit in no room, when switched on | Partly: online was a last resort, and the two live settings disagreed | Done, with one switch, off by default | `CAL-05` |
| Classes our teachers take for other departments stay out of the routine | Wrong: the solver gave them days and slots, and with the switch on it used CSE rooms | Done: left out by default. When switched on, they use only rooms set aside for other departments | `SEC-06` |
| Show needed and available slots, theory and lab separately | Missing | Done: Generate page and dashboard rings | `RM-02` |

### Faults found on the way, all fixed

- **Uploading a distribution could silently lose rows.** With the updated Spring 2027 file, 4 rows of other departments (7 classes) disappeared, because black text was read as red, which means "leave out". Their teachers would have looked free. The upload and the original file now give the same 922 classes.
- **Export could fail after the routine was finished**, when saved column letters clashed with the break. One test run lost its result this way after 44 minutes.
- Class totals that were formulas in the workbook were read as empty.
- An interrupted run lost everything. It now continues from the last finished step.
- Memory grew to 468 MB during a run, close to the server's 512 MB limit. It now peaks at about 300 MB.
- `npm run typecheck` checked nothing. It now checks the whole web app.

## C. Conflict analysis

| Conflict | What was decided |
| :--- | :--- |
| ECL-1: the configuration says available, the EEE form says fully booked | Committee answer: available |
| Physics lab: the calculation says 48 slots, the configuration books 7 of them | 41 is used |
| Theory: the calculation says 611, the configuration books 3 of them | 608 is used |
| R9 says EEE adjuncts' booked slots cannot be assured | Committee answer: booked means booked, for everyone |
| Two EEE teachers have different forms | Committee answer: use the EEE form |
| Lunch break slot left blank in the configuration | Committee answer: after slot 4 |
| Adjuncts with more than 3 classes: "normal rules" or limited gaps | Committee answer: gaps of at most 1 slot preferred, never more than 2 |
| Adjunct course count: course codes, sections, or classes | Section assignments: each course in each section counts once. This replaces the earlier choice, the workbook's total classes ÷ 28 |

**Not covered by any document:** 5 or more classes of one section on a Friday. It is avoided strongly, but allowed.

## D. Configuration requirements

Nothing about a semester is fixed in the code. All of this is set in the admin pages.

| Where | What can be set |
| :--- | :--- |
| Settings | Slots, break position, Friday prayer slot, semester name, online classes, classes for other departments (left out, or in their own rooms) |
| Policy Studio | Adjunct limits, days off, light-load extra day, green slots strict or preferred, gaps, weekly days by calendar, Friday arrangement, lab placement |
| Batches | Bi- or tri-semester (once per batch), days to avoid and their order |
| Courses | Classes per week, fixed room, lab placement |
| Course Assignments | Who teaches which course in which section, by file import or in the page |
| Faculty | Type, department, days off, booked and green slots, daily maximum |
| Rooms | Seats, booked slots, closed days, tri-semester use, rooms set aside for other departments |
| Generate | Ready check, semester review (Keep or Update), time limit, resume |

## E. Implementation summary

- **Solver.** It plans the week first, then each day with its rooms, and repairs only the days that fail. Rooms are decided together with the times, so every class has a real room.
- **Ready check.** It runs the solver's own checks before solving, names the row and the reason, and offers a fix. The saved distribution and uploaded files use the same check.
- **Resume.** The input and every finished step are saved, for admins only.
- **Course Assignments.** The distribution is the only record of who teaches what. The separate eligibility list is retired. Details: [COURSE_ASSIGNMENTS_CONSOLIDATION_REPORT.md](COURSE_ASSIGNMENTS_CONSOLIDATION_REPORT.md).
- **Classes for other departments.** By default the solver gives them no day, slot or room. The Faculty page lists them with the department's name, and the dashboard's teaching load shows them as a separate striped part of each teacher's bar. If a teacher's hours there are fixed, they belong in that teacher's booked slots; otherwise the routine may use the same time.
- **Dashboard.** Room Capacity rings, a flow of classes into rooms, and a table of when rooms are busy. They show CSE batches. Other departments appear only as a one-line note. Teachers still count every class they give.
- **Database.** One additive migration, its rollback, a verification script and a Spring 2027 values file.

**Change from the plan:** saved inputs are in an admin-only table instead of file storage, because anyone with the address can open files in the `timetables` storage.

## F. Testing and results

### Run and passed

**With the final code and the updated Spring 2027 workbook, on this PC, one core**

| Check | Result |
| :--- | :--- |
| Ready check | Ready, 1.5 s. Theory 602 needed of 608; computer labs 255 |
| Full routine | Complete in 290 s: 907 of 907 classes, every blocking counter 0. Another 15 classes for other departments were left out |
| Separate recount of the routine, without the engine's own checks | No teacher, room or section clash. No class in a booked slot, on a day off or online. No teacher over 5 days. No day with a single class. Tri-semester sections use 3 days at most |
| Adjunct limits by section assignments | All 29 adjuncts in the routine within their limit |
| Excel export | 907 classes on the 7 day sheets |

**Earlier in this work, before the last two changes**

These runs counted adjunct courses by total classes ÷ 28, and most also placed the classes for other departments (922 in total). They were not repeated.

| Check | Result |
| :--- | :--- |
| 12 full runs with different starting points, one core | All complete, 0 violations, 0 online. First routine after 35–283 s, finished in 263–579 s, peak memory 296–337 MB |
| Ways to handle seats | Counting rooms by size in every slot, and choosing exact rooms and seats together, each solved 8 of 8 cases in up to 400 s. Choosing rooms afterwards solved 7, sometimes with rooms that were too small. The first was kept |
| A made-up next semester with other batches, rooms and break | Complete in 178 s, 857 classes, through settings only |
| Interrupted runs | 15 tests passed, including one that kills the engine process and resumes |
| Server slowed to a tenth of a core, like Render's free plan | Complete after 223 s, then improving until about 44 minutes. Peak 279 MB. The Ready check took 70 s |

**Automated tests**

| Suite | Result |
| :--- | :--- |
| Web unit and integration tests | 429 passed |
| Web browser tests (Playwright) | 14 passed |
| Web typecheck and production build | Passed |
| Engine tests | Full suite: 462 passed, 4 skipped, 2 failed. Both failures expected the old behaviour. After correcting them, their files and the related ones passed (101 tests); the full suite was not repeated |
| Database checks on local PostgreSQL 18 | Passed |
| `flutter analyze` | No issues |

### Not run

- The migration on Staging or Production.
- The solver on Render. A run there was only imitated, on this PC at about a tenth of one core.
- The new pages with live data. They were checked with sample data and a local engine.
- How the semester review and resume cards look.
- The Flutter app on a device. Only an unused eligibility class and one admin link changed; `flutter analyze` finds no issues.

### Known and left alone

- On a 390 px wide screen, the "Scheduling Workbench" button overlaps the title on the Routine page. This is older than this work.

## G. Remaining decisions

1. **Apply the database changes?** On Staging: `20261217000000_routine_committee_rules.sql`, then `routine_committee_rules_verification.sql`, then `supabase/seed/private/clean_start_spring_2027_part_*.sql`. Production only after that, if you decide to. Then upload the new matrix and generate a new routine.
2. **How long may the free Render server take?** The default limit of 10 minutes is too short for it. The 45-minute option is a safer choice until a real run is measured.
3. **Confirm three courses.** GED-1116 counts as theory, CSE-4116 as a lab with 3 classes, and GED-1262 as a lab with 1 class, as the calculation document assumes.
4. **Keep the `timetables` storage public?** Anyone with a file's address can download a generated routine.
5. **Which rooms may other departments' classes use?** Only needed if you ever switch them on. No room is set aside for them today, so the solver would stop and say so.
6. **Keep the committee documents out of Git?** They name staff, and the repository is public. Adding `routine committe docs/` to `.gitignore` would do it.
7. **Two changes that are not from this work:** `SEARCH_SYSTEM.pdf` is deleted and `.claude/settings.json` is modified in the working tree.
8. **After the migration is applied,** the counts in `CLAUDE.md` and `AGENTS.md` (tables, migrations, time limit) need an update.
