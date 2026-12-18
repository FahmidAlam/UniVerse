"""Rule registry parity: every key the engine can emit maps to a canonical rule."""

from __future__ import annotations

import ast
import json
from pathlib import Path

import pytest

import policy_constraints
import preflight
import rule_registry as rr
from tools import sync_rule_registry

ENGINE_DIR = Path(__file__).resolve().parents[1]
MIGRATIONS_DIR = ENGINE_DIR.parent / "supabase" / "migrations"

# Returned by `_validate` / `_validate_rows` but not a violation counter.
NON_COUNTER_KEYS = {
    "required_offerings", "scheduled_offerings", "same_day_rule", "policy_violations",
    "soft_metrics", "resolved_faculty_off_days", "details", "ok",
    "applied_policy", "blocking_issues", "advisory_warnings",
    "lab_theory_pairs", "lab_theory_adjacent",
}


def _tree(name: str) -> ast.Module:
    return ast.parse((ENGINE_DIR / name).read_text(encoding="utf-8"))


def _strings(node: ast.AST) -> set[str]:
    """String values an expression can evaluate to (constant or conditional)."""
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return {node.value}
    if isinstance(node, ast.IfExp):
        return _strings(node.body) | _strings(node.orelse)
    return set()


def _calls(tree: ast.AST, name: str) -> list[ast.Call]:
    return [
        n for n in ast.walk(tree)
        if isinstance(n, ast.Call)
        and (getattr(n.func, "id", None) == name or getattr(n.func, "attr", None) == name)
    ]


def _kwarg(call: ast.Call, name: str) -> ast.AST:
    return next(k.value for k in call.keywords if k.arg == name)


def _function(tree: ast.Module, name: str) -> ast.FunctionDef:
    return next(n for n in ast.walk(tree) if isinstance(n, ast.FunctionDef) and n.name == name)


def _emitted_policy_violation_keys() -> set[str]:
    fn = _function(_tree("policy_constraints.py"), "validate_policy_compliance")
    calls = _calls(fn, "_record_violation")
    assert calls
    keys: set[str] = set()
    for call in calls:
        arg = call.args[0]
        values = _strings(arg)
        if isinstance(arg, ast.Name):
            for node in ast.walk(fn):
                if isinstance(node, ast.Assign) and any(
                    isinstance(t, ast.Name) and t.id == arg.id for t in node.targets
                ):
                    values |= _strings(node.value)
        assert values, f"Cannot resolve violation key at policy_constraints.py:{call.lineno}"
        keys |= values
    for call in _calls(_tree("committee_checks.py"), "record"):
        values = _strings(call.args[0])
        assert values, f"Cannot resolve violation key at committee_checks.py:{call.lineno}"
        keys |= values
    return keys


def _returned_dict_keys(module: str, function: str) -> set[str]:
    fn = _function(_tree(module), function)
    nested = {
        n for f in ast.walk(fn) if isinstance(f, ast.FunctionDef) and f is not fn for n in ast.walk(f)
    }
    returns = [
        n.value for n in ast.walk(fn)
        if isinstance(n, ast.Return) and isinstance(n.value, ast.Dict) and n not in nested
    ]
    assert returns
    return {k.value for d in returns for k in d.keys if isinstance(k, ast.Constant)}


def _subscript_assignments(module: str, variable: str) -> set[str]:
    return {
        t.slice.value
        for n in ast.walk(_tree(module)) if isinstance(n, ast.Assign)
        for t in n.targets
        if isinstance(t, ast.Subscript) and getattr(t.value, "id", None) == variable
        and isinstance(t.slice, ast.Constant)
    }


def test_ids_are_valid_unique_and_grouped_by_domain():
    ids = [r.id for r in rr.RULES]
    assert len(ids) == len(set(ids)) == 62
    assert all(rr.RULE_ID_PATTERN.match(i) for i in ids)
    assert [d.prefix for d in rr.DOMAINS] == ["CAL", "SEC", "FAC", "CRS", "RM", "ING", "GOV"]
    for domain in rr.DOMAINS:
        numbers = [int(i.split("-")[1]) for i in ids if i.startswith(domain.prefix + "-")]
        assert numbers == list(range(1, len(numbers) + 1)), domain.prefix
    for rule in rr.RULES:
        assert rule.enforcement in rr.ENFORCEMENT_KINDS
        assert rule.status in rr.RULE_STATUSES
        assert rule.title and rule.short_label and rule.summary


def test_every_policy_violation_key_is_registered():
    emitted = _emitted_policy_violation_keys()
    assert emitted == set(rr.POLICY_VIOLATION_KEYS)
    assert len(rr.POLICY_VIOLATION_KEYS) == 35
    for key in emitted:
        assert rr.rule_for_violation_key(key), key


@pytest.mark.parametrize(
    ("module", "function"),
    [("solver.py", "_validate"), ("parse_rendered.py", "_validate_rows")],
)
def test_every_validation_counter_is_registered(module: str, function: str):
    keys = _returned_dict_keys(module, function)
    if module == "solver.py":
        keys |= _subscript_assignments("solver.py", "validation")
    metrics = {k for r in rr.RULES for k in r.soft_metric_keys}
    unmapped = {
        k for k in keys - NON_COUNTER_KEYS if not rr.rule_for_violation_key(k) and k not in metrics
    }
    assert unmapped == set()


def test_every_soft_metric_is_registered():
    fn = _function(_tree("policy_constraints.py"), "validate_policy_compliance")
    metrics = next(
        n.value for n in ast.walk(fn)
        if isinstance(n, ast.Assign) and getattr(n.targets[0], "id", None) == "soft_metrics"
    )
    emitted = {k.value for k in metrics.keys if k is not None}
    checks = _tree("committee_checks.py")
    for function in ("_check_teachers", "_check_teaching_days", "_check_sections"):
        emitted |= _returned_dict_keys("committee_checks.py", function)
    emitted |= {
        t.slice.value
        for n in ast.walk(checks) if isinstance(n, ast.Assign)
        for t in n.targets
        if isinstance(t, ast.Subscript) and getattr(t.value, "id", None) == "soft"
    }
    assert emitted <= {k for r in rr.RULES for k in r.soft_metric_keys}


def test_every_preflight_check_uses_its_registered_rule():
    calls = _calls(_tree("preflight.py"), "_make_check")
    seen: set[str] = set()
    for call in calls:
        (check_id,) = _strings(_kwarg(call, "check_id"))
        (rule_id,) = _strings(_kwarg(call, "rule_id"))
        owner = rr.rule_for_preflight_check(check_id)
        assert owner is not None, check_id
        assert owner.id == rule_id, check_id
        seen.add(check_id)
    assert seen == {c for r in rr.RULES for c in r.preflight_check_ids}


def test_every_conflict_code_is_registered():
    emitted: set[str] = set()
    for module in ("policy_constraints.py", "solver.py", "committee_solver.py", "readiness.py"):
        for call in _calls(_tree(module), "make_conflict"):
            codes = _strings(_kwarg(call, "code"))
            rule_ids = _strings(_kwarg(call, "rule_id"))
            assert codes, f"Cannot resolve conflict code at {module}:{call.lineno}"
            emitted |= codes
            for code in codes:
                owner = rr.rule_for_conflict_code(code)
                assert owner is not None, code
                if code in rr.CONTEXTUAL_CONFLICT_CODES:
                    assert owner.id in rr.CONTEXTUAL_CONFLICT_CODES[code]
                else:
                    assert owner.id in rule_ids, code
    assert emitted == {c for r in rr.RULES for c in r.conflict_codes}


def test_conflict_payload_keeps_legacy_rule_beside_canonical_id():
    base = {"entity_type": "faculty", "entity_id": "EBH", "message": "m", "proven": True}
    conflict = policy_constraints.make_conflict(rule_id="FAC-07", code="faculty_daily_cap_exceeded", **base)
    assert conflict["rule"] == conflict["legacy_rule"] == "FACULTY_DAILY_CAP"
    assert conflict["rule_id"] == "FAC-07"
    assert conflict["legacy_ids"] == ["FACULTY_DAILY_CAP"]

    contractual = policy_constraints.make_conflict(
        rule_id="FAC-08", legacy_rule="R7", code="contractual_no_teachable_days", **base
    )
    assert (contractual["rule"], contractual["rule_id"]) == ("R7", "FAC-08")
    outcome = policy_constraints.make_conflict(rule_id="GOV-02", code="solver_time_limit_exhausted", **base)
    assert (outcome["rule"], outcome["rule_id"]) == ("D6", "GOV-02")


def test_preflight_report_carries_canonical_and_legacy_references():
    report = preflight.validate_policy_readiness({})
    assert report["checks"]
    for check in report["checks"]:
        rule = rr.get_rule(check["rule_id"])
        assert check["legacy_ids"] == list(rule.legacy_ids)
        assert check["category"] == rule.short_label
    assert all(rr.RULE_ID_PATTERN.match(i) for i in report["rule_coverage"])


def test_legacy_ids_resolve_without_loss():
    historical = [f"R{n}" for n in range(1, 17)] + [f"D{n}" for n in range(1, 7)] + [
        "CD1", "FACULTY_DAILY_CAP", "SECTION_DAILY_CAP",
    ]
    for legacy_id in historical:
        rule = rr.resolve_legacy_rule(legacy_id)
        assert rule is not None and legacy_id in rule.legacy_ids, legacy_id
    owners = {i: [r.id for r in rr.RULES if i in r.legacy_ids] for i in historical}
    assert {i for i, o in owners.items() if len(o) > 1} == set(rr.LEGACY_PRIMARY_RULE)
    assert rr.resolve_legacy_rule("R7 / D3").id == "FAC-04"
    assert rr.resolve_legacy_rule("fac-04").id == "FAC-04"
    assert rr.resolve_legacy_rule("R99") is None


def test_db_targets_exist_in_migrations():
    # `weights` belongs to the base `timetable_settings` table, which predates the
    # migration chain in this repository.
    predates_migrations = {"weights"}
    sql = "\n".join(p.read_text(encoding="utf-8") for p in sorted(MIGRATIONS_DIR.glob("*.sql")))
    for rule in rr.RULES:
        for target in rule.db_targets:
            for part in target.split("."):
                assert part in sql or part in predates_migrations, f"{rule.id}: {target}"


def test_generated_web_mirror_and_fixture_are_current():
    assert sync_rule_registry.stale_targets() == [], "Run: python engine/tools/sync_rule_registry.py"
    fixture = json.loads(sync_rule_registry.FIXTURE_PATH.read_text(encoding="utf-8"))
    assert fixture == rr.export_registry_snapshot()
