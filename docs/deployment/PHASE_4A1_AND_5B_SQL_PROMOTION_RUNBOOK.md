# UniVerse — Supabase SQL Promotion & Verification Runbook

> **Governance:** ZERO Supabase CLI is used or required. Every SQL script in this runbook is executed directly by the owner in **Supabase Dashboard → SQL Editor**.
> **Environment Order:** Always promote and verify on **Staging (`oqwvxplteqtlrhktsplj`)** first, run matching `BEGIN ... ROLLBACK` verification suites in `supabase/tests/`, and obtain explicit owner sign-off before promoting to **Production (`yxqyrjyzxitrgkhgauli`)**.

---

## 1. Pre-Flight Inspection Snapshot (Run on Target Project First)

Run [`supabase/diagnostics.sql`](../../supabase/diagnostics.sql) (or the compact summary query below) in **Supabase Dashboard → SQL Editor** to confirm current table count (full repository schema = **`42` `public.*` tables** across **27 migrations**):

```sql
select jsonb_pretty(jsonb_build_object(
  'db', current_database(),
  'table_count', (
    select count(*) from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p')
  ),
  'counts', jsonb_build_object(
    'profiles', (select count(*) from public.profiles),
    'whitelists', (select count(*) from public.whitelists),
    'routines', (select count(*) from public.routines),
    'timetable_rooms', (select count(*) from public.timetable_rooms),
    'timetable_faculty', (select count(*) from public.timetable_faculty),
    'timetable_settings', (select count(*) from public.timetable_settings),
    'timetable_course_eligibility', (select count(*) from public.timetable_course_eligibility)
  )
));
```

---

## 2. Canonical Migration Promotion Sequence (`supabase/migrations/`)

All migrations below are additive and idempotent-safe when applied in chronological order after the reconstructed 18-table baseline (`001`–`016`). Skip any wave already verified live on the target project via `diagnostics.sql`:

### Wave A — Academic Catalog, Track 2 Distribution & Phase 5B Hardening *(Baseline 37 Tables — Promoted on Staging & Production)*
1. `supabase/migrations/20261022140809_academic_catalog.sql`
2. `supabase/migrations/20261106130000_course_distribution_contract.sql`
3. `supabase/migrations/20261122160000_phase_5b_rls_and_storage_hardening.sql`
   - **Verify (`ROLLBACK`-safe):** `supabase/tests/phase_5b_rls_hardening_verification.sql`
   - **Rollback:** `supabase/reconciliation/rollback_phase_5b_rls_and_storage.sql`

### Wave B — Stage 5A Gate C, Stage 5C Gate D & Security/Storage Parity *(37 → 41 Tables)*
4. `supabase/migrations/20261127120000_stage_5a_gate_c_catalogs_and_policy.sql` (`catalog_courses`, `section_policies`, `policy_snapshots`, extended faculty/room columns, 3 Gate C RPCs)
   - **Verify (`ROLLBACK`-safe):** `supabase/tests/stage_5a_gate_c_rls_verification.sql`
   - **Rollback:** `supabase/reconciliation/rollback_20261127120000_stage_5a_gate_c.sql`
5. `supabase/migrations/20261127180000_stage_5c_gate_d_durable_jobs_and_archiving_publish.sql` (`solver_jobs`, `routines.teacher_codes text[]`, `routine_versions.snapshot_rows`/`storage_path`/`restored_from_version_id`, 12-param archiving `publish_routine()`, 1-click `restore_routine_version()`)
   - **Verify (`ROLLBACK`-safe):** `supabase/tests/stage_5c_gate_d_rls_verification.sql`
   - **Rollback:** `supabase/reconciliation/rollback_20261127180000_stage_5c_gate_d.sql`
6. `supabase/migrations/20261127220000_supabase_security_and_parity_hardening.sql` (`SET search_path = ''` on `guard_profile_role`/`calculate_is_late`/`match_documents`, `anon` revokes on 13 legacy tables, `TO authenticated` policy scoping, 4-bucket MIME/size parity)
   - **Verify (`ROLLBACK`-safe):** `supabase/tests/supabase_security_and_parity_verification.sql`
   - **Rollback:** `supabase/reconciliation/rollback_20261127220000_supabase_security_and_parity.sql`

### Wave C — Committee Matrix, Eligibility & Dynamic Solver Extensions *(41 → 42 Tables)*
7. `supabase/migrations/20261201000000_course_eligibility_section_rules.sql` (`preferred_sections text[]`, `section_constraint_mode`)
   - **Rollback:** `supabase/reconciliation/rollback_20261201000000_course_eligibility_section_rules.sql`
8. `supabase/migrations/20261202000000_dynamic_friday_jummah_period.sql` (`timetable_settings.friday_jummah_period`)
   - **Rollback:** `supabase/reconciliation/rollback_20261202000000_dynamic_friday_jummah_period.sql`
9. `supabase/migrations/20261205000000_course_distribution_board_snapshots.sql` (`public.timetable_distribution_boards` — *note: no rollback script file currently exists; tighten `read_all` RLS to admin-only `TO authenticated` in the next security hardening migration*)
10. `supabase/migrations/20261206000000_schedule_external_cohorts_setting.sql` (`timetable_settings.schedule_external_cohorts` — *note: no rollback script file currently exists*)
11. `supabase/migrations/20261212000000_allow_theory_in_cse_labs_setting.sql` (`timetable_settings.allow_theory_in_cse_labs`)
    - **Rollback:** `supabase/reconciliation/rollback_20261212000000_allow_theory_in_cse_labs_setting.sql`
12. `supabase/migrations/20261215000000_committee_test_config_enhancements.sql` (faculty `avoided_slots`, `preferred_slots_mode`, `pending_availability_mode`, `'contractual'`; room `booked_slots`, `unavailable_days`, `calendar_pool`; settings `low_credit_cse_theory_consecutive`, `guest_pending_availability_mode`; `catalog_courses.theory_slot_mode`)
    - **Rollback:** `supabase/reconciliation/rollback_20261215000000_committee_test_config_enhancements.sql`
13. `supabase/migrations/20261219000000_section_days_off_and_room_rules.sql` (5 columns: section required days off, batches kept out of a room, rooms a teacher asked for). Adds columns only; existing RLS covers them.
    - **Verify:** `supabase/tests/section_days_off_and_room_rules_verification.sql` (rolls back; prints `PASS`)
    - **Rollback:** `supabase/reconciliation/rollback_20261219000000_section_days_off_and_room_rules.sql`
    - The website and engine work before it runs; only these inputs stay locked.

---

## 3. Post-Promotion Sanity Checks (SQL Editor)

1. Confirm all `42` `public.*` tables have `rowsecurity = true`:
   ```sql
   select tablename, rowsecurity
   from pg_tables
   where schemaname = 'public' and rowsecurity = false;
   ```
   *(Expected: `0` rows.)*
2. Confirm zero `storage_auth_*` wildcard policies remain on `storage.objects`:
   ```sql
   select policyname, cmd
   from pg_policies
   where schemaname = 'storage' and tablename = 'objects'
   order by policyname;
   ```
3. Confirm all `18` `public.*` functions declare `search_path=""`:
   ```sql
   select proname, prosecdef, proconfig
   from pg_proc p
   join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
   order by proname;
   ```

---

## 4. Optional Staging/Local Clean Seed Pipeline (`supabase/seed/`)

**Staging / Local ONLY** (never run against Production without explicit owner approval):
1. `supabase/seed/private/clean_start_spring_2027_part_*.sql` (kept out of Git; deletes the old semester data, loads the new data and publishes the routine).
2. After the new website is deployed: `supabase/migrations/20261218000000_drop_course_eligibility.sql`.
