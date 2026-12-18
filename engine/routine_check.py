"""Check a routine that already exists against the saved rules.

Used for an uploaded routine file and for a routine edited by hand. It runs the
same final check as a generated routine, so the same routine gets the same
answer either way. Nothing is solved or saved.
"""

from __future__ import annotations

from typing import Any

import policy_constraints as pc
import rule_registry
import solver
from parse_rendered import is_service_row
from room_policy import is_cse_course

#: What a finished routine can show by itself. The distribution is not at hand,
#: so missing or extra classes cannot be judged here, and neither can clashes
#: that the callers already list in their own way.
_CHECKED = frozenset(rule_registry.POLICY_VIOLATION_KEYS)

#: Whether a class outside the preferred slots was avoidable can need the whole
#: week solved again, so here it is only pointed out.
_ADVICE = frozenset({"preferred_slot_violations"})


def check_rows(rows: list[dict[str, Any]], cfg: dict[str, Any]) -> dict[str, Any]:
    """`rows` need day, period, batch, section, subject_code, room and teachers."""
    policy = cfg.get("committee_policy")
    if policy is None:
        return {"checked": False, "ok": True, "rules": [], "unchecked_classes": 0}
    days = list(cfg["days"])
    periods = [p for p in cfg["periods"] if int(p["idx"]) not in cfg["excluded_periods"]]
    pmeta = {int(p["idx"]): p for p in periods}
    known = [r for r in rows if r.get("period") in pmeta and r.get("day") in days]
    dataset = _dataset_from(known, cfg)
    types = {(o["cohort"], o["code"]): o for o in dataset["offerings"]}
    final = []
    for r in known:
        key = (_cohort(r), pc.normalize_course_code(r["subject_code"]))
        if key not in types:
            continue  # a Special course, which the routine rules leave alone
        p = pmeta[int(r["period"])]
        teachers = list(types[key]["teachers"])
        final.append({
            **r, "subject_code": key[1], "time_start": str(p["start"]), "time_end": str(p["end"]),
            "room": r.get("room") or "TBA", "is_lab": types[key]["is_lab"], "teachers": teachers,
            "teacher_code": teachers[0] if teachers else None, "section": r.get("section") or "",
            "is_service": types[key]["is_service"],
        })
    validation = solver._validate(dataset, cfg, final, days, pmeta)
    out = []
    for key, count in (validation.get("policy_violations") or {}).items():
        rule = rule_registry.rule_for_violation_key(key)
        if key not in _CHECKED or rule is None or not count:
            continue
        out.append({
            "key": key, "rule_id": rule.id, "label": rule.violation_labels[key], "count": int(count),
            "blocking": key not in _ADVICE, "details": [{**d, "message": _in_words(d)} for d in validation["details"].get(key) or []],
        })
    out.sort(key=lambda item: (not item["blocking"], item["rule_id"]))
    return {
        "checked": True,
        "ok": not any(item["blocking"] for item in out),
        "rules": out,
        # Classes at a day or time that Settings does not have.
        "unchecked_classes": len(rows) - len(known),
    }


#: Parts of a violation that name who, what and when; the rest explains it.
_SUBJECT_KEYS = ("teacher", "section", "cohort", "batch", "code", "room", "day")


def _in_words(detail: dict[str, Any]) -> str:
    """One readable line, such as `64-A · Monday · periods 1, 4 · empty slots 2`."""
    who = [str(detail[k]) for k in _SUBJECT_KEYS if detail.get(k) not in (None, "")]
    rest = []
    for key, value in detail.items():
        if key in _SUBJECT_KEYS or key == "reason" or value in (None, "", [], {}):
            continue
        if isinstance(value, dict):
            value = ", ".join(f"{k} {v}" for k, v in value.items())
        elif isinstance(value, (list, tuple, set)):
            value = ", ".join(str(v) for v in value)
        rest.append(f"{key.replace('_', ' ')} {value}")
    return " · ".join([*who, *([str(detail["reason"])] if detail.get("reason") else rest)])


def _cohort(row: dict[str, Any]) -> str:
    return f"{row['batch']}-{row['section']}" if row.get("section") else str(row["batch"])


def _dataset_from(rows: list[dict[str, Any]], cfg: dict[str, Any]) -> dict[str, Any]:
    """The requirement this routine fulfils, read back from the routine itself."""
    found: dict[tuple[str, str], dict[str, Any]] = {}
    for r in rows:
        code = pc.normalize_course_code(r["subject_code"])
        o = found.setdefault((_cohort(r), code), {
            "oid": len(found), "code": code, "title": str(r.get("subject") or ""), "cohort": _cohort(r),
            "batch": str(r["batch"]), "section": str(r.get("section") or ""), "credit": None,
            "course_dept": "CSE" if is_cse_course(code, None) else None, "students": None,
            "sessions_basis": "routine", "teachers": [], "is_lab": bool(r.get("is_lab")),
            "is_service": bool(r.get("is_service", is_service_row(str(r["batch"]), str(r.get("section") or ""), None))), "source_rows": [], "pending_faculty_source_rows": [],
            "required_sessions": 0,
        })
        o["required_sessions"] += 1
        for t in r.get("teachers") or r.get("teacher_codes") or ([r["teacher_code"]] if r.get("teacher_code") else []):
            t = str(t).strip().upper()
            if t and t not in o["teachers"]:
                o["teachers"].append(t)
    placed = {key: o["required_sessions"] for key, o in found.items()}
    dataset = pc.apply_policy_to_dataset(
        {"offerings": list(found.values()), "sessions": [], "meta": {}, "warnings": []}, cfg
    )
    offerings = [{**o, "required_sessions": placed[o["cohort"], o["code"]]} for o in dataset["offerings"]]
    return {**dataset, "offerings": offerings}


def add_to_upload(parsed: dict[str, Any], config: dict[str, Any] | None) -> None:
    """Judge an uploaded routine by the saved Committee Rules too (the upload page can switch this off)."""
    validation = parsed["validation"]
    applied = validation["applied_policy"]
    if not applied.get("check_committee_rules") or not (config or {}).get("policy_snapshot"):
        applied["check_committee_rules"] = False
        return
    result = check_rows(parsed["rows"] + parsed["service_rows"], solver.load_config(override=config))
    validation["committee_rules"] = result
    for item in result["rules"]:
        entry = {"key": item["key"], "label": item["label"], "count": item["count"]}
        validation["blocking_issues" if item["blocking"] else "advisory_warnings"].append(entry)
        validation["details"][item["key"]] = item["details"]
        if item["blocking"]:
            validation.setdefault("policy_violations", {})[item["key"]] = item["count"]
    if not result["ok"]:
        validation["ok"] = False
    if result["unchecked_classes"]:
        parsed["warnings"].append(
            f"{result['unchecked_classes']} class(es) are at a time that is not in Settings, "
            "so the Committee Rules were not checked for them."
        )
