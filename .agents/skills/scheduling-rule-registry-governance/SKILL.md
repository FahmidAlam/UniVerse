---
name: scheduling-rule-registry-governance
description: Authoritative Single-Source-of-Truth rule taxonomy, dynamic numbering standard (CAL/SEC/FAC/CRS/RM/ING/GOV), legacy cross-reference preservation (R1-R16, D1-D6, CD1), and anti-drift lifecycle protocol for all UniVerse scheduling, validation, ingest, room, faculty, section, and governance rules across engine/, supabase/, apps/web/, lib/, and docs/. Mandatory whenever adding, modifying, surfacing, renaming, or auditing any scheduling or validation rule.
---

# UniVerse Scheduling Rule Registry & Dynamic Governance Skill

Prevent rule-numbering collisions, unnumbered orphan rules, contradictory UI copy, and Routine Committee confusion by maintaining **one canonical, domain-prefixed, extensible rule registry** across the entire UniVerse stack (`engine/`, `apps/web/`, `lib/`, `supabase/`, and `docs/`).

---

## 1. Core Mandate (Never Repeat Historical Drift)

1. **Zero Ad-Hoc Rule IDs or Hardcoded Copy:** Never invent standalone ALL-CAPS engine strings (`FACULTY_DAILY_CAP`, `SECTION_DAILY_CAP`, `COURSE_ELIGIBILITY`), leak raw clarification footnotes (`D3`, `D5`, `D6`) into user-facing UI badges, or hardcode rule descriptions independently across multiple React/Flutter/Python files.
2. **One Canonical Registry, Consumed Everywhere:** Every enforced scheduling, ingest, preflight, validation, or governance rule MUST have a single entry in the canonical registry (backend source of truth + mirrored typed frontend registry verified by automated parity tests).
3. **Committee-First Clarity + Full Historical Traceability:**
   - **To the Routine Committee (UI):** Show plain-English titles first (e.g., *Permanent Faculty Off-Days*), paired with a quiet, consistent canonical domain badge (e.g., `FAC-04`). Never force committee members to decipher mixed `R7 / D3`, `R12 / D5`, `CD1`, or unnumbered cards side by side.
   - **To Audits & Historical Records:** Preserve `legacy_ids` (e.g., `["R7", "D3"]`, `["R12", "D5"]`, `["CD1"]`) in registry metadata, expandable reference tooltips, and docs so historical committee minutes (`docs/timetable-audit-2026-10-20/16-*`, `18-*`) remain 100% traceable forever.
4. **Zero Silent Rule Loss & Zero Fabrication:** Every existing hard constraint, soft objective, preflight check, validation counter, and DB invariant must map cleanly to a canonical rule entry. Never drop a rule to simplify numbering, and never invent a rule entry that lacks real backend enforcement.

---

## 2. Canonical 7-Domain Extensible Rule Taxonomy (`<DOMAIN>-<NN>`)

Use **domain-prefixed, zero-padded two-digit codes** (`CAL-01`, `SEC-01`, `FAC-01`, `CRS-01`, `RM-01`, `ING-01`, `GOV-01`).

**Why Domain-Prefixed Codes Are Timeless:**
- A flat `R1`–`R16` list breaks the moment you add rule #17 (e.g., a new faculty rule lands at `R17`, disconnected from `R4`–`R9`).
- With 7 academic domains, any future rule appends naturally to its own domain (`FAC-09`, `RM-09`, `SEC-06`) without ever renumbering existing rules or breaking external references.
- **Immutability Rule:** Once a canonical ID (e.g., `FAC-04`) is assigned and shipped, **never reuse or reassign that ID to a different rule**. If a rule is retired, mark its status `"deprecated"` and keep its ID reserved.

### The 7 Canonical Domains (Unified Pillars Across Settings, Committee Rules, Preflight & Diagnostics)

| Domain Prefix | Committee Pillar Name | Scope & Examples of Owned Rules | Historical IDs Absorbed |
| :--- | :--- | :--- | :--- |
| **`CAL`** | **Calendar, Time Grid & Breaks** | Daily period grid (`6` vs `7` slots) & non-overlapping clocks (`CAL-01`), dynamic midday break detection (`CAL-02`), dynamic Friday Jummah hard block (`CAL-03`), Friday load minimization (`CAL-04`), daytime exhaustion & last-resort online slot minimization (`CAL-05`), late-slot avoidance (`CAL-06`). | `R15` + unnumbered Friday/Online/Break rules |
| **`SEC`** | **Section & Cohort Schedules** | Consecutive 2-day section weekends & overrides (`SEC-01`), batch off-day fairness spread `<= 1` (`SEC-02`), section internal gap integrity (`SEC-03`), section daily load bounds — hard min-2, `2–5` target, `6` hard cap, daily span & edge anchoring (`SEC-04`), cohort day compactness (`SEC-05`), non-numeric/retake & external cohort scheduling mode (`SEC-06`). | `R1`, `R2`, `D1`, `R3`, `SECTION_DAILY_CAP` + unnumbered cohort rules |
| **`FAC`** | **Faculty Availability & Workload** | External/booked hard slot exclusions (`FAC-01`), guest/external availability whitelist & pending mode (`FAC-02`), adjunct distinct-course weekly day bands (`FAC-03`), permanent faculty off-days, 3-day authorization & Hybrid auto-resolution (`FAC-04`), preferred (`soft`/`strict`) & avoided slots (`FAC-05`), SUST adjunct compactness & single half-day (`FAC-06`), faculty daily load bounds — `0–4` target, `5` hard cap (`FAC-07`), contractual faculty mode (`FAC-08`). | `R4`, `R5`, `R6`, `D4`, `R7`, `D3`, `R8`, `R9`, `FACULTY_DAILY_CAP` + contractual mode |
| **`CRS`** | **Courses, Credits & Assignments** | Sessional credit-to-session counts (`1.0->1`, `1.5->2`, `2.0->3`), 2+1 consecutive lab pair & opt-in break-crossing gate (`CRS-01`), low-credit CSE theory consecutive block vs 1-slot + automatic `ML` exception + 3-credit spread (`CRS-02`), same-offering same-day ban & symmetry breaking (`CRS-03`), lab–theory sibling adjacency (`CRS-04`), Course Assignments as the only source of who teaches what (`CRS-05`), sections without a teacher (`CRS-06`). | `R12`, `D5`, `R13`, `D2`, `COURSE_ELIGIBILITY` + core course rules |
| **`RM`** | **Rooms, Lab Pools & Capacity** | Unified 5-pool room roles (`general`, `gallery`, `cse_lab`, `ecl_lab`, `physics_lab`) & alias integrity (`RM-01`), dynamic 3-tier course room-pool classification (`RM-02`), shared `ECL` lab windows & exclusivity (`RM-03`), `Physics Lab` exclusivity & windows (`RM-04`), room whole-day unavailability & booked/available windows + named non-digit rooms (`RM-05`), CSE lab theory overflow with strict sessional priority (`RM-06`), tri-semester room isolation (`RM-07`), room headcount capacity & joint-section gallery priority (`RM-08`). | `R10`, `R11`, `R14` + 5-pool, overflow, tri-semester & capacity rules |
| **`ING`** | **Distribution & Workbook Ingestion** | Immutable source workbook, SHA-256 provenance, `A`–`L` audited corrections & formula/cached `J`/`L` verification (`ING-01`), offering consolidation, split/co-teacher & `B+C` preservation & session-count precedence (`ING-02`), hidden/zero-height, red-row & strikethrough exclusion (`ING-03`), non-timetabled project/thesis exclusion (`ING-04`), clock-aware rendered-workbook validation (`ING-05`), zero-trust OOXML upload & rate/concurrency security guards (`ING-06`). | `CD1` + ingest/parser/security rules |
| **`GOV`** | **Core Integrity, Diagnostics & Publication** | Exactly-one session placement & zero teacher/section/room clashes (`GOV-01`), no silent hard-rule relaxation & structured solver outcomes (`GOV-02`), 19-counter + policy pre-publish validation gate (`GOV-03`), non-destructive archiving publish, scope isolation & optimistic concurrency `40001` (`GOV-04`), Dashboard Scheduling Health composite scoring (`GOV-05`). | `R16`, `D6` + core clash, publish & health rules |

---

## 3. Canonical Rule Entry Schema (Single Source of Truth)

Every entry in the canonical registry (Python `engine/rule_registry.py` + mirrored TypeScript `apps/web/src/core/rules/ruleRegistry.ts`, validated by cross-stack JSON/test parity) MUST define:

```json
{
  "id": "FAC-04",
  "domain": "FAC",
  "title": "Permanent Faculty Off-Days & Hybrid Resolution",
  "short_label": "Permanent Off-Days",
  "legacy_ids": ["R7", "D3"],
  "enforcement": "hard",
  "status": "active",
  "summary": "Permanent faculty require 2 weekly off-days (or 3 with explicit authorization). When 0–1 off-days are declared and Hybrid Resolution is enabled, the solver auto-resolves 2 off-days with provenance.",
  "configurable_at": ["/admin/timetable/faculty", "/admin/scheduling"],
  "preflight_check_ids": ["r7-permanent-offdays"],
  "conflict_codes": ["permanent_invalid_off_days"],
  "violation_keys": ["r7_permanent_offday_violations"],
  "soft_metric_keys": ["resolved_faculty_off_days"],
  "db_targets": ["timetable_faculty.off_days", "timetable_faculty.allow_three_off_days", "policy_snapshots"]
}
```

### Mandatory Structural Invariants
1. **Unique `id`:** Regex `^(CAL|SEC|FAC|CRS|RM|ING|GOV)-\d{2}$`. Never duplicated, never recycled.
2. **Every Emitted Backend Key Must Map 1:1:** Every `policy_violations` key, `_validate` blocking counter, `preflight.py` `check_id`, and `make_conflict` `code` MUST exist in at least one registry entry. Unmapped keys fail CI tests.
3. **Every UI Policy Ledger, Diagnostics Scorecard, Validation Gate & Preflight Badge Reads from the Registry:** Zero hand-typed duplicate rule descriptions across screens (`TimetableSettingsPage`, `CommitteeRulesPage`, `SolverDiagnosticsPanel`, `GenerateRoutineTab`, `validationGate.ts`).
4. **Dynamic Copy Interpolation (Zero Stale Hardcoding):** Rules whose parameters are dynamic (e.g., `CAL-03` `friday_jummah_period`, `SEC-03` `max_section_internal_gap`, `CRS-01` `1.0cr -> 1/wk`, `FAC-04` Hybrid off-day mode) MUST render their **actual configured runtime value**, never hardcoded strings like `"Friday P4"` or `"1–1.5 Cr = 2/wk"`.
5. **Expand–Contract API & DB Compatibility:**
   - Emit canonical `rule_id` (e.g., `"FAC-04"`) alongside backward-compatible `legacy_rule` (e.g., `"R7"`) and keep existing JSON dict keys (`r7_permanent_offday_violations`, `faculty_daily_cap_violations`, etc.) intact so existing tests, stored `timetable_runs.validation` JSONB archives, and Flutter Mobile clients never break.
   - Never rename live PostgreSQL columns solely to match new rule codes; map existing columns cleanly in `db_targets`.

---

## 4. Dynamic Lifecycle Protocol (How Agents Add, Update, or Retire Rules)

Whenever **any** agent (Antigravity, Claude Code, Codex) implements a new scheduling/validation rule or modifies an existing rule's semantics:

1. **Classify First:** Pick the single matching domain (`CAL`, `SEC`, `FAC`, `CRS`, `RM`, `ING`, `GOV`). Check if the change refines an existing rule entry (update its `summary`/keys) or introduces a distinct new rule (assign the **next unused sequential `NN`** in that domain, e.g., `FAC-09`).
2. **Update Registry First (Before Writing Logic or UI):**
   - Add/update the entry in `engine/rule_registry.py` (and shared parity fixture if present).
   - Mirror the exact entry in `apps/web/src/core/rules/ruleRegistry.ts`.
3. **Wire Engine, DB & UI From Registry Constants:**
   - `engine/preflight.py`, `engine/policy_constraints.py`, `engine/solver.py`: Reference the registry `id` (and keep legacy keys/aliases for backward compatibility).
   - `apps/web/`: Pull title, domain pillar, badge ID, summary, and `validationGate.ts` violation label from `ruleRegistry.ts`.
   - `lib/` (if visible on Mobile Student/Teacher screens): Keep mobile copy concise, accurate, and dynamically bound (never hardcode `Friday P4` when clock/period is configurable).
4. **Verify Cross-Stack Parity Before Handoff:**
   - Run the automated registry parity tests (Python `pytest` + React Web `vitest`) proving:
     - Zero duplicate canonical IDs
     - Every `engine/policy_constraints.py` `policy_violations` key and `preflight.py` check maps to a registered rule AND has a human-readable label in `apps/web/src/features/routine/services/validationGate.ts`
     - Python registry IDs & domains match TypeScript registry IDs & domains 1:1
     - Zero stale legacy mismatches (`R1–R15` vs `R1–R16`, hardcoded `Friday P4`, stale credit counts)
5. **Update Docs:** Update [`docs/audit/SYSTEM_RULES_EXACT_INVENTORY.md`](../../../docs/audit/SYSTEM_RULES_EXACT_INVENTORY.md) (or the canonical rule reference doc) and `docs/backend/02_TIMETABLE_ENGINE_AND_SOLVER_ARCHITECTURE.md` in the same PR.

---

## 5. Committee-Friendly UI Presentation Standard

- **Unified Pillar Structure Everywhere:** `TimetableSettingsPage`, `CommitteeRulesPage` (both Live and Preview modes), `PreflightReadinessStage`, and `SolverDiagnosticsPanel` MUST group rules using the **same canonical domain labels** (never 2 sections in one place, 4 pillars in another, and 5 pillars in a third).
- **Consistent Pill Format:** Display `Plain-English Rule Name` as primary text + compact monospace canonical code pill (e.g., `FAC-04`) in `--ink-muted` / `--bg-raised`. Show `legacy_ids` (e.g., *Committee Ref: R7 / D3*) only inside subtle tooltips, searchable ledger metadata, or expandable details — never as primary button/toggle labels.
- **No Unnumbered Mystery Cards:** Every rule card on `GenerateRoutineTab`, `TimetableSettingsPage`, `ManageFacultyPage`, `ManageRoomsPage`, and `SolverDiagnosticsPanel` displays its canonical domain badge consistently so the Routine Committee can cross-reference any setting, preflight warning, solver conflict, and validation error by one exact code.
- **Mandatory UI/UX Approval Gate:** Per `AGENTS.md` / `CLAUDE.md`, present grounded UI layout alternatives and obtain explicit user approval before applying material visual/layout changes to existing admin screens.
