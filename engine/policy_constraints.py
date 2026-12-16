"""Stage 5B R1-R16 & D1-D6 CP-SAT policy constraints, diagnostics, and validator.

Keeps committee policy modeling, grid/break topology, D6 structured conflict
diagnostics, and independent post-placement validation cleanly separated from
spreadsheet ingestion and FastAPI HTTP routing.
"""

from __future__ import annotations

import math
import re
from collections import Counter, defaultdict
from dataclasses import dataclass
from typing import Any

from ortools.sat.python import cp_model

import domain
import rule_registry
from ingest import normalize_course_code
from room_policy import (
    classify_lab_kind,
    classify_room_pool_role,
    is_cse_course,
    is_cse_theory_overflow_eligible,
    is_ecl_room,
    is_eee_course,
    is_gallery_room,
    is_physics_lab_course,
    is_physics_lab_room,
    parse_room_pool_override,
    parse_theory_slot_mode,
    room_key,
    slot_overlaps_window,
    slot_within_window,
    to_minutes,
)

MIN_MIDDAY_BREAK_MINUTES = 15.0

OUTCOME_OPTIMAL = "OPTIMAL"
OUTCOME_FEASIBLE = "FEASIBLE"
OUTCOME_INFEASIBLE = "INFEASIBLE"
OUTCOME_TIME_LIMIT = "TIME_LIMIT_EXHAUSTED"
OUTCOME_UNKNOWN = "UNKNOWN"
OUTCOME_INPUT_ERROR = "INPUT_ERROR"

ROUTE_BY_ENTITY = {
    "faculty": "/admin/timetable/faculty",
    "room": "/admin/timetable/rooms",
    "section": "/admin/timetable/batches",
    "course": "/admin/timetable/courses",
    "policy": "/admin/scheduling",
    "settings": "/admin/timetable/settings",
}


class SolverOutcomeError(RuntimeError):
    """RuntimeError subclass carrying structured D6 outcome & conflict payload."""

    def __init__(self, message: str, payload: dict[str, Any]) -> None:
        super().__init__(message)
        self.payload = payload
        self.outcome = payload.get("outcome", OUTCOME_INFEASIBLE)
        self.conflicts = payload.get("conflicts", [])


@dataclass(frozen=True)
class GridTopology:
    """Ordered teachable period indices and dynamic midday break structure (R15)."""

    regular_pidx: list[int]
    online_pidx: list[int]
    break_after_period: int | None
    day_teachable_pidx: dict[int, list[int]]
    day_grid_pidx: dict[int, list[int]]
    pre_break_pidx: dict[int, list[int]]
    post_break_pidx: dict[int, list[int]]
    non_break_adj_pairs: dict[int, list[tuple[int, int]]]
    break_adj_pairs: dict[int, list[tuple[int, int]]]
    neighbors: dict[int, list[int]]


def atomic_groups(batch: Any, section: Any) -> set[tuple[str, str]]:
    """Expand joint sections (e.g. `B+C`) into atomic `(batch, section)` members."""
    b_str = str(batch)
    raw_sec = str(section or "").strip()
    if not raw_sec:
        return {(b_str, "")}
    return {(b_str, member.strip()) for member in raw_sec.split("+") if member.strip()}


def normalize_section_label(value: Any) -> str:
    """Normalize a section key such as `67-F+G` for eligibility comparisons."""
    return re.sub(r"\s*\+\s*", "+", re.sub(r"\s*-\s*", "-", str(value or "").strip())).upper()


def build_grid_topology(
    days: list[str],
    periods: list[dict[str, Any]],
    online_periods: set[int],
    blocked_periods: dict[str, set[int]],
    break_after_period: int | None = None,
) -> GridTopology:
    """Compute teachable slot order and dynamic midday break topology from config."""
    regular = sorted(
        (p for p in periods if int(p["idx"]) not in online_periods),
        key=lambda p: to_minutes(str(p["start"])),
    )
    online = sorted(
        (p for p in periods if int(p["idx"]) in online_periods),
        key=lambda p: to_minutes(str(p["start"])),
    )
    regular_pidx = [int(p["idx"]) for p in regular]
    online_pidx = [int(p["idx"]) for p in online]

    resolved_break: int | None = None
    if break_after_period is not None and int(break_after_period) in regular_pidx[:-1]:
        resolved_break = int(break_after_period)
    elif len(regular) >= 2:
        best_gap = 0.0
        for prev, nxt in zip(regular, regular[1:]):
            gap = to_minutes(str(nxt["start"])) - to_minutes(str(prev["end"]))
            if gap >= MIN_MIDDAY_BREAK_MINUTES and gap > best_gap:
                best_gap = gap
                resolved_break = int(prev["idx"])

    break_pos = (
        regular_pidx.index(resolved_break)
        if resolved_break is not None and resolved_break in regular_pidx
        else None
    )

    day_teachable_pidx: dict[int, list[int]] = {}
    day_grid_pidx: dict[int, list[int]] = {}
    pre_break_pidx: dict[int, list[int]] = {}
    post_break_pidx: dict[int, list[int]] = {}
    non_break_adj_pairs: dict[int, list[tuple[int, int]]] = {}
    break_adj_pairs: dict[int, list[tuple[int, int]]] = {}
    global_neighbors: dict[int, set[int]] = {int(p["idx"]): set() for p in periods}

    for di, dname in enumerate(days):
        day_blocked = blocked_periods.get(dname, set())
        base_seq = regular_pidx if regular_pidx else online_pidx
        seq = [p for p in base_seq if p not in day_blocked]
        day_teachable_pidx[di] = seq
        day_grid_pidx[di] = list(base_seq)

        if break_pos is not None and regular_pidx:
            pre_set = set(regular_pidx[: break_pos + 1])
            post_set = set(regular_pidx[break_pos + 1 :])
            pre_break_pidx[di] = [p for p in seq if p in pre_set]
            post_break_pidx[di] = [p for p in seq if p in post_set]
        else:
            pre_break_pidx[di] = list(seq)
            post_break_pidx[di] = []

        nb_pairs: list[tuple[int, int]] = []
        br_pairs: list[tuple[int, int]] = []
        for idx_a, idx_b in zip(regular_pidx, regular_pidx[1:]):
            if idx_a in day_blocked or idx_b in day_blocked:
                continue
            if resolved_break is not None and idx_a == resolved_break:
                br_pairs.append((idx_a, idx_b))
            else:
                nb_pairs.append((idx_a, idx_b))
                global_neighbors.setdefault(idx_a, set()).add(idx_b)
                global_neighbors.setdefault(idx_b, set()).add(idx_a)

        non_break_adj_pairs[di] = nb_pairs
        break_adj_pairs[di] = br_pairs

    neighbors = {p: sorted(nbs) for p, nbs in global_neighbors.items()}
    return GridTopology(
        regular_pidx=regular_pidx,
        online_pidx=online_pidx,
        break_after_period=resolved_break,
        day_teachable_pidx=day_teachable_pidx,
        day_grid_pidx=day_grid_pidx,
        pre_break_pidx=pre_break_pidx,
        post_break_pidx=post_break_pidx,
        non_break_adj_pairs=non_break_adj_pairs,
        break_adj_pairs=break_adj_pairs,
        neighbors=neighbors,
    )


def make_conflict(
    *,
    rule_id: str,
    code: str,
    entity_type: str,
    entity_id: str,
    message: str,
    proven: bool,
    severity: str = "blocker",
    suggested_route: str | None = None,
    context: dict[str, Any] | None = None,
    legacy_rule: str | None = None,
) -> dict[str, Any]:
    """Build one structured conflict.

    `rule` keeps its historical value (`R7`, `FACULTY_DAILY_CAP`, ...) for stored
    runs and older clients; `rule_id` is the canonical registry ID.
    """
    reference = rule_registry.rule_reference(rule_id, legacy_rule)
    return {
        "rule": reference["legacy_rule"],
        **reference,
        "severity": severity,
        "code": code,
        "entity_type": entity_type,
        "entity_id": entity_id,
        "message": message,
        "suggested_route": suggested_route or ROUTE_BY_ENTITY.get(entity_type, "/admin/scheduling"),
        "proven": bool(proven),
        **(context or {}),
    }


def effective_physics_codes(cfg: dict[str, Any]) -> set[str]:
    codes: set[str] = set()
    policy: domain.CommitteePolicySnapshot | None = cfg.get("committee_policy")
    if policy is not None:
        codes.update(normalize_course_code(c) for c in policy.physics_lab_course_codes if normalize_course_code(c))
    for c_code in cfg.get("physics_lab_course_codes") or ():
        normalized = normalize_course_code(c_code)
        if normalized:
            codes.add(normalized)
    for c_code, c_meta in (cfg.get("courses_catalog") or {}).items():
        if isinstance(c_meta, dict) and c_meta.get("is_physics_lab"):
            normalized = normalize_course_code(c_code)
            if normalized:
                codes.add(normalized)
    return codes


def _lookup_room_meta(room_name: str, cfg: dict[str, Any]) -> dict[str, Any]:
    room_metadata = cfg.get("room_metadata")
    if not room_metadata:
        return {}
    meta = room_metadata.get(room_name)
    if meta is not None:
        return meta
    aliases = cfg.get("room_aliases") or {}
    target_key = room_key(room_name, aliases)
    for k, m in room_metadata.items():
        if room_key(k, aliases) == target_key:
            return m or {}
    return {}


def room_is_open_at(
    room_name: str,
    day_name: str,
    period_idx: int,
    pmeta: dict[int, dict[str, Any]],
    cfg: dict[str, Any],
) -> bool:
    """True when `room_name` is available at `(day_name, period_idx)` under R10/R11/R14.

    Hard-excludes whole-day `unavailable_days` and per-slot `booked_slots`
    before checking `available_slots` whitelists.
    """
    meta = _lookup_room_meta(room_name, cfg)
    if not meta:
        return True

    raw_unavail = meta.get("unavailable_days")
    if raw_unavail:
        day_cf = str(day_name).strip().casefold()
        for d in raw_unavail:
            if str(d).strip().casefold() == day_cf:
                return False

    booked = meta.get("booked_slots")
    avail = meta.get("available_slots")
    if booked:
        pm = pmeta.get(int(period_idx))
        for blk in booked:
            if slot_overlaps_window(blk, day_name, int(period_idx), pm):
                return False
    else:
        pm = None

    if avail:
        if pm is None:
            pm = pmeta.get(int(period_idx))
        return any(slot_within_window(w, day_name, int(period_idx), pm) for w in avail)
    # If `available_slots` is explicitly empty on an ECL/Physics room, treat as zero availability.
    if "available_slots" in meta:
        role = str(meta.get("room_pool_role") or "").strip().lower()
        if role in ("ecl_lab", "physics_lab"):
            return False
    return True


def effective_guest_pending_availability_mode(
    profile: dict[str, Any] | None,
    cfg: dict[str, Any],
) -> str:
    """Resolve how empty `available_slots` on guest/external faculty is handled.

    Returns 'strict_whitelist' (classic R5 hard block) or 'open_until_declared'.
    Per-faculty override wins over global settings/policy_snapshot.
    """
    if profile:
        per_fac = str(profile.get("pending_availability_mode") or "inherit").strip().lower()
        if per_fac in ("strict_whitelist", "open_until_declared"):
            return per_fac
    raw_global = cfg.get("guest_pending_availability_mode")
    if raw_global is not None:
        g = str(raw_global).strip().lower()
        if g in ("strict_whitelist", "open_until_declared"):
            return g
    policy: domain.CommitteePolicySnapshot | None = cfg.get("committee_policy")
    if policy is not None:
        p_mode = str(getattr(policy, "guest_pending_availability_mode", "strict_whitelist")).strip().lower()
        if p_mode in ("strict_whitelist", "open_until_declared"):
            return p_mode
    return "strict_whitelist"


def effective_low_credit_cse_theory_consecutive(cfg: dict[str, Any]) -> bool:
    """True when 1-2 credit CSE theory courses default to 2 consecutive slots on 1 day (R13)."""
    if "low_credit_cse_theory_consecutive" in cfg and cfg["low_credit_cse_theory_consecutive"] is not None:
        return bool(cfg["low_credit_cse_theory_consecutive"])
    policy: domain.CommitteePolicySnapshot | None = cfg.get("committee_policy")
    if policy is not None:
        return bool(getattr(policy, "low_credit_cse_theory_consecutive", True))
    return False


_ML_CONSECUTIVE_TITLE_RE = re.compile(r"\bmachine\s+learning\b", re.IGNORECASE)
_ML_ABBREV_TITLE_RE = re.compile(r"(?<![A-Za-z])ML(?![A-Za-z])")


def is_machine_learning_theory_title(title: object) -> bool:
    """Detect Machine Learning (ML) 2-credit theory offerings eligible for the committee consecutive-pair exception."""
    text = str(title or "").strip()
    if not text:
        return False
    return bool(_ML_CONSECUTIVE_TITLE_RE.search(text) or _ML_ABBREV_TITLE_RE.search(text))


def resolve_course_theory_slot_mode(
    offering: dict[str, Any],
    cfg: dict[str, Any],
) -> str:
    """Resolve per-course R13 theory slot mode: 'consecutive_pair', 'single_slot', or 'default'."""
    direct = parse_theory_slot_mode(offering.get("theory_slot_mode"))
    if direct in ("consecutive_pair", "single_slot"):
        return direct

    code = normalize_course_code(offering.get("code") or offering.get("subject_code"))
    courses_catalog = cfg.get("courses_catalog") or {}
    cat = courses_catalog.get(code)
    if isinstance(cat, dict):
        cat_mode = parse_theory_slot_mode(cat.get("theory_slot_mode")) or parse_theory_slot_mode(cat.get("notes"))
        if cat_mode in ("consecutive_pair", "single_slot"):
            return cat_mode

    explicit_codes: set[str] = set()
    for c_code in cfg.get("consecutive_theory_course_codes") or ():
        nc = normalize_course_code(c_code)
        if nc:
            explicit_codes.add(nc)
    policy: domain.CommitteePolicySnapshot | None = cfg.get("committee_policy")
    if policy is not None:
        for c_code in getattr(policy, "consecutive_theory_course_codes", ()) or ():
            nc = normalize_course_code(c_code)
            if nc:
                explicit_codes.add(nc)
    if code and code in explicit_codes:
        return "consecutive_pair"

    # Committee rule: 2-credit Machine Learning (ML) theory defaults to 2 consecutive
    # classes/week even when global 1-slot mode is active, unless explicitly overridden.
    cr = offering.get("credit")
    if (
        not offering.get("is_lab")
        and not offering.get("is_service")
        and cr is not None
        and abs(float(cr) - 2.0) < 1e-6
        and is_machine_learning_theory_title(offering.get("title") or (cat.get("title") if isinstance(cat, dict) else ""))
    ):
        return "consecutive_pair"

    return "default"


def is_r13_consecutive_theory_offering(
    offering: dict[str, Any],
    cfg: dict[str, Any],
) -> bool:
    """Single source of truth for whether an offering requires an R13 2-consecutive-slot block.

    Supports both global semester toggle (`low_credit_cse_theory_consecutive`) and
    per-course overrides (`consecutive_pair` / `single_slot` / `consecutive_theory_course_codes`).
    """
    if offering.get("is_lab") or offering.get("is_service"):
        return False

    mode = resolve_course_theory_slot_mode(offering, cfg)
    if mode == "consecutive_pair":
        return True
    if mode == "single_slot":
        return False

    if not effective_low_credit_cse_theory_consecutive(cfg):
        return False

    code = normalize_course_code(offering.get("code") or offering.get("subject_code"))
    dept = offering.get("course_dept")
    cr = offering.get("credit")
    return (
        is_cse_course(code, dept)
        and cr is not None
        and any(abs(float(cr) - target) < 1e-6 for target in (1.0, 1.5, 2.0))
    )


def is_single_slot_two_credit_theory_offering(
    offering: dict[str, Any],
    cfg: dict[str, Any],
) -> bool:
    """True when a 2.0-credit non-service theory offering runs as 1 class/week
    (1-slot-per-class mode or explicit per-course `single_slot` override)."""
    if offering.get("is_lab") or offering.get("is_service"):
        return False
    if is_r13_consecutive_theory_offering(offering, cfg):
        return False
    mode = resolve_course_theory_slot_mode(offering, cfg)
    if mode == "single_slot":
        return True
    cr = offering.get("credit")
    if cr is None or abs(float(cr) - 2.0) >= 1e-6:
        return False
    if cfg.get("low_credit_cse_theory_consecutive") is False:
        return True
    policy: domain.CommitteePolicySnapshot | None = cfg.get("committee_policy")
    if policy is not None and not bool(getattr(policy, "low_credit_cse_theory_consecutive", True)):
        return True
    return False


def room_fits_students(room_name: str, students: int | None, cfg: dict[str, Any]) -> bool:
    if students is None:
        return True
    cap = (cfg.get("room_metadata") or {}).get(room_name, {}).get("capacity")
    return cap is None or int(students) <= int(cap)


DEFAULT_FACULTY_TARGET_MAX_CLASSES_PER_DAY = 4
DEFAULT_MAX_FACULTY_CLASSES_PER_DAY = 5
FACULTY_WORST_CASE_FIVE_PENALTY = 150
DEFAULT_SECTION_MIN_CLASSES_PER_DAY = 2
DEFAULT_SECTION_TARGET_MAX_CLASSES_PER_DAY = 5
DEFAULT_SECTION_HARD_MAX_CLASSES_PER_DAY = 6
SECTION_UNDER_MIN_DAILY_PENALTY = 250
SECTION_UNDER_MIN_DAILY_SOFT_FALLBACK_PENALTY = 12
SECTION_WORST_CASE_SIX_PENALTY = 5000
SECTION_SPAN_OVER_TARGET_PENALTY = 1500
SECTION_INTERNAL_HOLE_PENALTY = 35
SECTION_INTERNAL_BLOCKED_HOLE_PENALTY = 10
SECTION_INTERNAL_HOLE2_PENALTY = 70
SECTION_NON_EDGE_ANCHORED_PENALTY = 20
DEFAULT_MAX_SECTION_INTERNAL_GAP = 2
DEFAULT_FRIDAY_LOAD_PENALTY_WEIGHT = 45
CSE_LAB_OVERFLOW_SOFT_PENALTY = 12


def effective_max_faculty_classes_per_day(cfg: dict[str, Any]) -> int | None:
    """Resolve hard per-faculty daily class cap (default 5; None/0 only if explicitly disabled)."""
    policy: domain.CommitteePolicySnapshot | None = cfg.get("committee_policy")
    if "max_faculty_classes_per_day" in cfg:
        raw = cfg.get("max_faculty_classes_per_day")
        if raw is None:
            return None
        val = int(raw)
        return val if val > 0 else None
    if policy is not None:
        val = int(getattr(policy, "max_faculty_classes_per_day", DEFAULT_MAX_FACULTY_CLASSES_PER_DAY))
        return val if val > 0 else None
    return DEFAULT_MAX_FACULTY_CLASSES_PER_DAY


def effective_faculty_target_max_classes_per_day(cfg: dict[str, Any]) -> int | None:
    """Resolve normal preferred faculty daily ceiling (default 4; 5 is worst-case only)."""
    hard_cap = effective_max_faculty_classes_per_day(cfg)
    policy: domain.CommitteePolicySnapshot | None = cfg.get("committee_policy")
    if "faculty_target_max_classes_per_day" in cfg:
        raw = cfg.get("faculty_target_max_classes_per_day")
        if raw is None:
            return None
        val = int(raw)
        target = val if val > 0 else None
    elif policy is not None:
        val = int(
            getattr(
                policy,
                "faculty_target_max_classes_per_day",
                DEFAULT_FACULTY_TARGET_MAX_CLASSES_PER_DAY,
            )
        )
        target = val if val > 0 else None
    else:
        target = DEFAULT_FACULTY_TARGET_MAX_CLASSES_PER_DAY

    if target is not None and hard_cap is not None:
        return min(target, hard_cap)
    return target


def effective_section_daily_bounds(cfg: dict[str, Any]) -> tuple[int, int | None, int | None]:
    """Resolve `(target_min, target_max, hard_max)` daily class bounds for active section days.

    Default: min 2, normal max 5, worst-case hard cap 6 (avoided unless needed for feasibility).
    """
    policy: domain.CommitteePolicySnapshot | None = cfg.get("committee_policy")

    if "section_min_classes_per_day" in cfg and cfg["section_min_classes_per_day"] is not None:
        target_min = max(0, int(cfg["section_min_classes_per_day"]))
    elif policy is not None:
        target_min = max(
            0,
            int(getattr(policy, "section_min_classes_per_day", DEFAULT_SECTION_MIN_CLASSES_PER_DAY)),
        )
    else:
        target_min = DEFAULT_SECTION_MIN_CLASSES_PER_DAY

    if "section_target_max_classes_per_day" in cfg:
        raw_tmax = cfg["section_target_max_classes_per_day"]
        target_max = int(raw_tmax) if raw_tmax is not None and int(raw_tmax) > 0 else None
    elif policy is not None:
        val = int(
            getattr(
                policy,
                "section_target_max_classes_per_day",
                DEFAULT_SECTION_TARGET_MAX_CLASSES_PER_DAY,
            )
        )
        target_max = val if val > 0 else None
    else:
        target_max = DEFAULT_SECTION_TARGET_MAX_CLASSES_PER_DAY

    if "section_hard_max_classes_per_day" in cfg:
        raw_hmax = cfg["section_hard_max_classes_per_day"]
        hard_max = int(raw_hmax) if raw_hmax is not None and int(raw_hmax) > 0 else None
    elif policy is not None:
        val = int(
            getattr(
                policy,
                "section_hard_max_classes_per_day",
                DEFAULT_SECTION_HARD_MAX_CLASSES_PER_DAY,
            )
        )
        hard_max = val if val > 0 else None
    else:
        hard_max = DEFAULT_SECTION_HARD_MAX_CLASSES_PER_DAY

    if hard_max is not None and target_max is not None:
        target_max = min(target_max, hard_max)
    if target_max is not None and target_min > target_max:
        target_min = target_max
    return target_min, target_max, hard_max


def effective_max_section_internal_gap(cfg: dict[str, Any]) -> int:
    """Resolve hard section internal gap cap (always <= 2 consecutive empty slots)."""
    policy: domain.CommitteePolicySnapshot | None = cfg.get("committee_policy")
    if policy is not None:
        return min(DEFAULT_MAX_SECTION_INTERNAL_GAP, max(0, int(policy.max_section_internal_gap)))
    raw = cfg.get("max_section_internal_gap")
    if raw is None:
        return DEFAULT_MAX_SECTION_INTERNAL_GAP
    return min(DEFAULT_MAX_SECTION_INTERNAL_GAP, max(0, int(raw)))


def lab_theory_sibling_code(code: str) -> str | None:
    """Theory code a lab must sit beside (even last digit `d` -> `d-1`), else None.

    E.g. CSE-1102 -> CSE-1101. Codes not ending in an even digit have no sibling.
    """
    m = re.search(r"(\d)\s*$", code)
    if m is None or int(m.group(1)) % 2 != 0:
        return None
    return code[:m.start(1)] + str(int(m.group(1)) - 1) + code[m.end(1):]


def section_daily_minimum_is_attainable(
    courses: list[dict[str, Any]],
    *,
    topology: GridTopology,
    cfg: dict[str, Any],
) -> bool:
    """False only when SEC-04's hard daily minimum is *proven* impossible for one section.

    Counting sessions and days is necessary but not sufficient: a same-day pair,
    a lab glued to its theory, or labs pinned to separate days can leave a class
    that has no possible companion. This solves the section on its own, ignoring
    every other section, so a False here means the full timetable could never
    have met the minimum either. Shared by the solver and the validator so both
    apply the same hard/soft decision.

    Each course is `{oid, cohort, code, count, mode, slots}` where `slots` is the
    set of `(day_index, period_idx)` it may use and `mode` is one of
    `r13` / `r12` / `exempt` / `single`.
    """
    target_min, _target_max, hard_max = effective_section_daily_bounds(cfg)
    if target_min <= 1:
        return True

    m = cp_model.CpModel()
    y: dict[tuple[int, int, int], cp_model.IntVar] = {}
    used_periods: dict[int, set[int]] = defaultdict(set)
    for c in courses:
        for di, p in c["slots"]:
            y[(c["oid"], di, p)] = m.NewBoolVar(f"y_{c['oid']}_{di}_{p}")
            used_periods[di].add(p)

    def at(oid: int, di: int, p: int) -> Any:
        return y.get((oid, di, p), 0)

    def on_day(oid: int, di: int) -> Any:
        return sum(at(oid, di, p) for p in used_periods[di])

    day_indices = sorted(used_periods)
    for c in courses:
        oid, count, mode = c["oid"], int(c["count"]), c["mode"]
        m.Add(sum(on_day(oid, di) for di in day_indices) == count)

        if mode == "r13" and count == 2:
            blocks = []
            for di in day_indices:
                for a, b in topology.non_break_adj_pairs.get(di, []):
                    if (oid, di, a) in y and (oid, di, b) in y:
                        block = m.NewBoolVar(f"blk_{oid}_{di}_{a}")
                        m.AddImplication(block, y[(oid, di, a)])
                        m.AddImplication(block, y[(oid, di, b)])
                        blocks.append(block)
            m.Add(sum(blocks) == 1)
        elif mode == "r12":
            if count >= 3:
                doubles = []
                for di in day_indices:
                    double = m.NewBoolVar(f"dbl_{oid}_{di}")
                    m.Add(on_day(oid, di) <= 1 + double)
                    doubles.append(double)
                m.Add(sum(doubles) <= 1)
        elif mode != "exempt":
            for di in day_indices:
                m.Add(on_day(oid, di) <= 1)

    # Hard lab/theory adjacency puts both siblings on the same day. With unequal
    # counts only the shorter course is fully paired, so only it is constrained.
    if cfg.get("lab_adjacency", "hard") == "hard":
        by_code = {(c["cohort"], c["code"]): c for c in courses}
        for lab in courses:
            theory = by_code.get((lab["cohort"], lab_theory_sibling_code(lab["code"])))
            if theory is None or "r13" in (lab["mode"], theory["mode"]):
                continue
            for short, long in ((lab, theory), (theory, lab)):
                if int(short["count"]) > int(long["count"]):
                    continue
                for di in day_indices:
                    m.Add(on_day(short["oid"], di) <= on_day(long["oid"], di))
                    for p in used_periods[di]:
                        if (short["oid"], di, p) in y:
                            m.Add(
                                y[(short["oid"], di, p)]
                                <= sum(at(long["oid"], di, q) for q in topology.neighbors.get(p, []))
                            )

    gap_window = effective_max_section_internal_gap(cfg) + 1
    total = sum(int(c["count"]) for c in courses)
    for di in day_indices:
        occ = {p: sum(at(c["oid"], di, p) for c in courses) for p in used_periods[di]}
        for terms in occ.values():
            m.Add(terms <= 1)
        if hard_max is not None and total > hard_max:
            m.Add(sum(occ.values()) <= hard_max)

        # The minimum counts on-campus periods only; online ones stay exempt.
        grid = topology.day_grid_pidx.get(di, [])
        active = m.NewBoolVar(f"active_{di}")
        daytime = sum(occ.get(p, 0) for p in grid)
        m.Add(daytime >= target_min * active)
        m.Add(daytime <= len(grid) * active)

        for i, p_first in enumerate(grid):
            for j in range(i + 1, len(grid)):
                if p_first not in occ or grid[j] not in occ:
                    continue
                ends = occ[p_first] + occ[grid[j]]
                if hard_max is not None and j - i >= hard_max:
                    m.Add(ends <= 1)
                for k in range(i + 1, j - gap_window + 1):
                    m.Add(ends - sum(occ.get(q, 0) for q in grid[k:k + gap_window]) <= 1)

    probe = cp_model.CpSolver()
    probe.parameters.num_workers = 1
    # Tiny model: presolve and LP cost more than the search they would save.
    probe.parameters.cp_model_presolve = False
    probe.parameters.linearization_level = 0
    # Deterministic budget: solver and validator must reach the same answer.
    probe.parameters.max_deterministic_time = 2.0
    return probe.Solve(m) != cp_model.INFEASIBLE


def effective_friday_penalty_weight(cfg: dict[str, Any]) -> int:
    """Resolve soft per-class penalty for Friday placements (default 45; 0 disables)."""
    if "friday_penalty_weight" in cfg and cfg["friday_penalty_weight"] is not None:
        return max(0, int(cfg["friday_penalty_weight"]))
    weights = cfg.get("weights") or {}
    if isinstance(weights, dict) and "friday_penalty" in weights and weights["friday_penalty"] is not None:
        return max(0, int(weights["friday_penalty"]))
    policy: domain.CommitteePolicySnapshot | None = cfg.get("committee_policy")
    if policy is not None:
        return max(0, int(getattr(policy, "friday_load_penalty_weight", DEFAULT_FRIDAY_LOAD_PENALTY_WEIGHT)))
    return DEFAULT_FRIDAY_LOAD_PENALTY_WEIGHT


def effective_allow_theory_in_cse_labs(cfg: dict[str, Any]) -> bool:
    """True when CSE theory courses may overflow into remaining free CSE lab slots."""
    if "allow_theory_in_cse_labs" in cfg:
        return bool(cfg["allow_theory_in_cse_labs"])
    if "pool_cse_labs_for_theory" in cfg:
        return bool(cfg["pool_cse_labs_for_theory"])
    policy: domain.CommitteePolicySnapshot | None = cfg.get("committee_policy")
    if policy is not None:
        return bool(getattr(policy, "allow_theory_in_cse_labs", False))
    return False


def resolved_room_pools_detailed(cfg: dict[str, Any]) -> dict[str, list[str]]:
    """Return unified room pools across all 5 room types + combined theory/lab pools.

    Keys: 'general', 'gallery', 'cse_lab', 'ecl_lab', 'physics_lab', 'theory', 'lab'.
    """
    aliases = cfg.get("room_aliases") or {}
    lab_rooms = list(cfg.get("lab_rooms") or [])
    theory_rooms = list(cfg.get("theory_rooms") or [])
    room_meta = cfg.get("room_metadata") or {}

    if cfg.get("ecl_lab_rooms") is not None:
        ecl_rooms = list(cfg["ecl_lab_rooms"])
    else:
        ecl_rooms = [
            r for r in lab_rooms
            if classify_room_pool_role(
                {**room_meta.get(r, {}), "name": r, "is_lab": room_meta.get(r, {}).get("is_lab", True)},
                aliases,
            ) == "ecl_lab"
        ]
    ecl_set = set(ecl_rooms)

    if cfg.get("physics_lab_rooms") is not None:
        phy_rooms = list(cfg["physics_lab_rooms"])
    else:
        phy_rooms = [
            r for r in lab_rooms
            if r not in ecl_set
            and classify_room_pool_role(
                {**room_meta.get(r, {}), "name": r, "is_lab": room_meta.get(r, {}).get("is_lab", True)},
                aliases,
            ) == "physics_lab"
        ]
    phy_set = set(phy_rooms)

    if cfg.get("cse_lab_rooms") is not None:
        cse_rooms = list(cfg["cse_lab_rooms"])
    else:
        cse_rooms = [r for r in lab_rooms if r not in ecl_set and r not in phy_set]

    if cfg.get("gallery_rooms") is not None:
        gallery_rooms = list(cfg["gallery_rooms"])
    else:
        gallery_rooms = [
            r for r in theory_rooms
            if classify_room_pool_role(
                {**room_meta.get(r, {}), "name": r, "is_lab": False},
                aliases,
            ) == "gallery"
        ]
    gal_set = set(gallery_rooms)

    if cfg.get("general_rooms") is not None:
        general_rooms = list(cfg["general_rooms"])
    else:
        general_rooms = [r for r in theory_rooms if r not in gal_set]

    # Ensure combined theory and lab lists stay complete & deduplicated in stable order
    combined_theory = list(dict.fromkeys([*general_rooms, *gallery_rooms, *theory_rooms]))
    combined_lab = list(dict.fromkeys([*cse_rooms, *ecl_rooms, *phy_rooms, *lab_rooms]))

    return {
        "general": general_rooms,
        "gallery": gallery_rooms,
        "cse_lab": cse_rooms,
        "ecl_lab": ecl_rooms,
        "physics_lab": phy_rooms,
        "theory": combined_theory,
        "lab": combined_lab,
    }


def resolved_room_pools(cfg: dict[str, Any]) -> tuple[list[str], list[str], list[str], list[str], list[str]]:
    """Return `(lab_rooms, ecl_rooms, phy_rooms, cse_rooms, theory_rooms)` with unified pool fallback."""
    pools = resolved_room_pools_detailed(cfg)
    return (
        pools["lab"],
        pools["ecl_lab"],
        pools["physics_lab"],
        pools["cse_lab"],
        pools["theory"],
    )


def is_trimester_room(room_name: str, cfg: dict[str, Any]) -> bool:
    """True when `room_name` is explicitly allocated to the tri-semester room pool."""
    meta = _lookup_room_meta(room_name, cfg)
    pool = str(meta.get("calendar_pool") or "").strip().lower()
    return pool in ("tri_semester", "trimester")


def is_trimester_section_cohort(batch: Any, section: Any, cfg: dict[str, Any]) -> bool:
    """True when a cohort belongs to a `trimester` calendar system in `section_policies`."""
    groups = atomic_groups(batch, section)
    if not groups:
        return False
    sections_catalog: dict[tuple[str, str], dict[str, Any]] = cfg.get("sections_catalog") or {}
    policy: domain.CommitteePolicySnapshot | None = cfg.get("committee_policy")
    override_cal: dict[tuple[str, str], str] = {}
    if policy is not None:
        for ov in policy.section_weekend_overrides:
            override_cal[(ov.batch.strip(), ov.section.strip().upper())] = str(
                getattr(ov, "calendar_system", "") or ""
            ).strip().lower()

    matched_any = False
    for b_raw, s_raw in groups:
        key = (str(b_raw).strip(), str(s_raw).strip().upper())
        sec_meta = sections_catalog.get(key)
        cal = (
            str(sec_meta.get("calendar_system") or "").strip().lower()
            if isinstance(sec_meta, dict)
            else override_cal.get(key, "")
        )
        if cal in ("trimester", "tri_semester"):
            matched_any = True
        elif cal:
            return False
    return matched_any


def tri_semester_room_pools(cfg: dict[str, Any]) -> dict[str, list[str]]:
    """Return the subset of rooms explicitly marked `calendar_pool = 'tri_semester'`."""
    pools = resolved_room_pools_detailed(cfg)
    return {
        "general": [r for r in pools["general"] if is_trimester_room(r, cfg)],
        "gallery": [r for r in pools["gallery"] if is_trimester_room(r, cfg)],
        "theory": [r for r in pools["theory"] if is_trimester_room(r, cfg)],
        "cse_lab": [r for r in pools["cse_lab"] if is_trimester_room(r, cfg)],
    }


def offering_room_pool(
    offering: dict[str, Any],
    cfg: dict[str, Any],
    physics_codes: set[str],
    *,
    include_cse_lab_overflow: bool = False,
) -> tuple[list[str], str]:
    """Return `(eligible_room_names, pool_kind_label)` for an offering."""
    is_lab = bool(offering.get("is_lab"))
    code = str(offering.get("code") or "").strip().upper()
    dept = offering.get("course_dept")
    override = parse_room_pool_override(offering.get("room_pool_override"))
    pools = resolved_room_pools_detailed(cfg)
    is_tri = is_trimester_section_cohort(offering.get("batch"), offering.get("section"), cfg)
    tri_pools = tri_semester_room_pools(cfg) if is_tri else None

    if is_lab:
        lab_kind = classify_lab_kind(
            code,
            dept,
            physics_lab_course_codes=physics_codes,
            is_physics_lab=bool(offering.get("is_physics_lab")),
            room_pool_override=override,
        )
        if lab_kind == "physics":
            return list(pools["physics_lab"]), "Physics lab"
        if lab_kind == "ecl":
            return list(pools["ecl_lab"]), "ECL lab"
        if tri_pools is not None and tri_pools["cse_lab"]:
            return list(tri_pools["cse_lab"]), "Tri-semester CSE lab"
        return list(pools["cse_lab"]), "CSE lab"

    if override == "gallery":
        return list(pools["gallery"]), "Gallery"

    if tri_pools is not None and tri_pools["theory"]:
        return list(tri_pools["theory"]), "Tri-semester theory"

    base_theory = list(pools["theory"])
    if (
        include_cse_lab_overflow
        and effective_allow_theory_in_cse_labs(cfg)
        and is_cse_theory_overflow_eligible(code, dept, is_lab=False, room_pool_override=override)
    ):
        return base_theory + list(pools["cse_lab"]), "theory (+CSE lab overflow)"
    return base_theory, "theory"


def apply_policy_to_dataset(dataset: dict[str, Any], cfg: dict[str, Any]) -> dict[str, Any]:
    """Enrich offerings with Gate C catalogs and R12/R13 session counts without mutating source bytes."""
    courses_catalog = {
        normalize_course_code(code): metadata
        for code, metadata in (cfg.get("courses_catalog") or {}).items()
        if normalize_course_code(code)
    }
    course_room_overrides = {
        normalize_course_code(code): value
        for code, value in (cfg.get("course_room_overrides") or {}).items()
        if normalize_course_code(code)
    }
    sections_catalog: dict[tuple[str, str], dict[str, Any]] = cfg.get("sections_catalog") or {}
    policy: domain.CommitteePolicySnapshot | None = cfg.get("committee_policy")
    physics_codes = effective_physics_codes(cfg)
    weeks = max(1, int(cfg.get("weeks_in_term", 14)))

    offerings = [dict(o) for o in dataset.get("offerings", [])]
    warnings = list(dataset.get("warnings") or [])
    policy_warnings = list(dataset.get("policy_warnings") or [])

    changed = False
    for o in offerings:
        code = normalize_course_code(o.get("code"))
        o["code"] = code
        cat = courses_catalog.get(code)
        explicit_pool = parse_room_pool_override(course_room_overrides.get(code))
        if explicit_pool is None and cat:
            explicit_pool = (
                parse_room_pool_override(cat.get("room_pool"))
                or parse_room_pool_override(cat.get("room_pool_override"))
                or parse_room_pool_override(cat.get("notes"))
            )

        if cat:
            if o.get("credit") is None and cat.get("credit") is not None:
                o["credit"] = float(cat["credit"])
            if not o.get("course_dept") and cat.get("dept_code"):
                o["course_dept"] = cat["dept_code"]
            cat_theory_mode = parse_theory_slot_mode(cat.get("theory_slot_mode")) or parse_theory_slot_mode(cat.get("notes"))
            if cat_theory_mode in ("consecutive_pair", "single_slot"):
                o["theory_slot_mode"] = cat_theory_mode

        if explicit_pool is not None:
            o["room_pool_override"] = explicit_pool
            if explicit_pool in ("theory", "gallery"):
                o["is_lab"] = False
                o["is_physics_lab"] = False
            elif explicit_pool == "physics_lab":
                o["is_lab"] = True
                o["is_physics_lab"] = True
            else:
                o["is_lab"] = True
                o["is_physics_lab"] = False
            changed = True
        elif cat:
            if cat.get("class_type") in ("lab", "theory"):
                o["is_lab"] = cat["class_type"] == "lab"
                if cat["class_type"] == "theory":
                    o["is_physics_lab"] = False
                changed = True
            if cat.get("is_physics_lab") or cat.get("requires_physics_lab"):
                o["is_physics_lab"] = True
                o["is_lab"] = True
                changed = True

        if (
            o.get("room_pool_override") not in ("theory", "gallery", "cse_lab", "ecl_lab")
            and is_physics_lab_course(code, physics_codes)
        ):
            o["is_physics_lab"] = True
            o["is_lab"] = True

        if o.get("students") is None:
            sec_key = (str(o.get("batch") or "").strip(), str(o.get("section") or "").strip().upper())
            sec_meta = sections_catalog.get(sec_key)
            if sec_meta and sec_meta.get("student_count") is not None:
                o["students"] = int(sec_meta["student_count"])

        if policy is not None:
            credit = o.get("credit")
            is_lab = bool(o.get("is_lab"))
            is_service = bool(o.get("is_service"))
            dept = o.get("course_dept")
            old_req = int(o.get("required_sessions", 2))
            classes_total = o.get("classes_total")
            source_natural = (
                max(1, math.ceil(int(classes_total) / weeks))
                if classes_total is not None and int(classes_total) > 0
                else None
            )

            if is_lab and credit is not None:
                cr = float(credit)
                expected_lab: int | None = None
                if abs(cr - 1.0) < 1e-6:
                    expected_lab = 1
                elif abs(cr - 1.5) < 1e-6:
                    expected_lab = 2
                elif abs(cr - 2.0) < 1e-6:
                    expected_lab = 3

                if expected_lab is not None:
                    if (source_natural is not None and source_natural != expected_lab) or old_req != expected_lab:
                        msg = (
                            f"{code} {o['cohort']}: the sessional pattern (CRS-01) requires {expected_lab} weekly class(es) for a "
                            f"{cr}-credit sessional (distribution had {source_natural or old_req}/wk)."
                        )
                        warnings.append(msg)
                        policy_warnings.append(
                            make_conflict(
                                rule_id="CRS-01",
                                code="r12_credit_count_override",
                                entity_type="course",
                                entity_id=code,
                                message=msg,
                                severity="warning",
                                proven=True,
                            )
                        )
                    if old_req != expected_lab:
                        o["required_sessions"] = expected_lab
                        o["sessions_basis"] = "r12_credit_policy"
                        changed = True
            elif (not is_lab) and (not is_service):
                if is_r13_consecutive_theory_offering(o, cfg):
                    expected = 2
                    if (source_natural is not None and source_natural != expected) or old_req != expected:
                        cr_label = f"{float(credit)}-credit " if credit is not None else ""
                        msg = (
                            f"{code} {o['cohort']}: the theory slot pattern (CRS-02) requires {expected} consecutive weekly classes "
                            f"for {cr_label}theory course (distribution had {source_natural or old_req}/wk)."
                        )
                        warnings.append(msg)
                        policy_warnings.append(
                            make_conflict(
                                rule_id="CRS-02",
                                code="r13_credit_count_override",
                                entity_type="course",
                                entity_id=code,
                                message=msg,
                                severity="warning",
                                proven=True,
                            )
                        )
                    if old_req != expected:
                        o["required_sessions"] = expected
                        o["sessions_basis"] = "r13_credit_policy"
                        changed = True
                elif is_single_slot_two_credit_theory_offering(o, cfg):
                    expected = 1
                    if (source_natural is not None and source_natural != expected) or old_req != expected:
                        cr_label = f"{float(credit)}-credit " if credit is not None else ""
                        msg = (
                            f"{code} {o['cohort']}: 1-slot-per-class mode (CRS-02) sets {expected} weekly class "
                            f"for {cr_label}theory course (distribution had {source_natural or old_req}/wk)."
                        )
                        warnings.append(msg)
                        policy_warnings.append(
                            make_conflict(
                                rule_id="CRS-02",
                                code="r13_credit_count_override",
                                entity_type="course",
                                entity_id=code,
                                message=msg,
                                severity="warning",
                                proven=True,
                            )
                        )
                    if old_req != expected:
                        o["required_sessions"] = expected
                        o["sessions_basis"] = "r13_single_slot_policy"
                        changed = True
                elif (
                    credit is not None
                    and abs(float(credit) - 3.0) < 1e-6
                    and o.get("sessions_basis") != "classes_total"
                ):
                    expected = 2
                    if old_req != expected:
                        msg = (
                            f"{code} {o['cohort']}: Committee credit rule requires {expected} weekly classes "
                            f"for 3.0-credit theory course (distribution had {old_req}/wk)."
                        )
                        warnings.append(msg)
                        policy_warnings.append(
                            make_conflict(
                                rule_id="CRS-02",
                                code="r13_credit_count_override",
                                entity_type="course",
                                entity_id=code,
                                message=msg,
                                severity="warning",
                                proven=True,
                            )
                        )
                        o["required_sessions"] = expected
                        o["sessions_basis"] = "r13_credit_policy"
                        changed = True
        elif o.get("sessions_basis") != "fixed":
            credit = o.get("credit")
            is_lab = bool(o.get("is_lab"))
            is_service = bool(o.get("is_service"))
            old_req = int(o.get("required_sessions", 2))
            if is_lab and credit is not None and o.get("sessions_basis") == "class_per_week":
                cr = float(credit)
                expected_lab: int | None = None
                if abs(cr - 1.0) < 1e-6:
                    expected_lab = 1
                elif abs(cr - 1.5) < 1e-6:
                    expected_lab = 2
                elif abs(cr - 2.0) < 1e-6:
                    expected_lab = 3
                if expected_lab is not None and old_req != expected_lab:
                    o["required_sessions"] = expected_lab
                    o["sessions_basis"] = "r12_credit_policy"
                    changed = True
            elif (not is_lab) and (not is_service):
                if is_r13_consecutive_theory_offering(o, cfg):
                    if old_req != 2:
                        o["required_sessions"] = 2
                        o["sessions_basis"] = "r13_credit_policy"
                        changed = True
                elif is_single_slot_two_credit_theory_offering(o, cfg):
                    if old_req != 1:
                        o["required_sessions"] = 1
                        o["sessions_basis"] = "r13_single_slot_policy"
                        changed = True
                elif (
                    credit is not None
                    and abs(float(credit) - 3.0) < 1e-6
                    and o.get("sessions_basis") == "class_per_week"
                ):
                    if old_req != 2:
                        o["required_sessions"] = 2
                        o["sessions_basis"] = "r13_credit_policy"
                        changed = True

    sessions = list(dataset.get("sessions") or [])
    if changed or courses_catalog:
        new_sessions: list[dict[str, Any]] = []
        sid = 0
        for o in offerings:
            teachers = list(o.get("teachers") or [])
            primary = teachers[0] if teachers and not o.get("pending_faculty_source_rows") else None
            for occ in range(1, int(o["required_sessions"]) + 1):
                new_sessions.append(
                    {
                        "sid": sid,
                        "oid": o["oid"],
                        "code": o["code"],
                        "title": o["title"],
                        "teacher": primary,
                        "teachers": teachers,
                        "batch": o["batch"],
                        "section": o["section"],
                        "cohort": o["cohort"],
                        "is_lab": bool(o.get("is_lab")),
                        "is_service": bool(o.get("is_service")),
                        "occurrence": occ,
                    }
                )
                sid += 1
        sessions = new_sessions

    out = dict(dataset)
    out["offerings"] = offerings
    out["sessions"] = sessions
    out["warnings"] = warnings
    out["policy_warnings"] = policy_warnings
    if isinstance(dataset.get("meta"), dict):
        meta = dict(dataset["meta"])
        meta["sessions"] = len(sessions)
        meta["render_sessions"] = sum(1 for s in sessions if not s.get("is_service"))
        meta["service_sessions"] = sum(1 for s in sessions if s.get("is_service"))
        meta["sessions_per_week_histogram"] = dict(
            sorted(Counter(int(o["required_sessions"]) for o in offerings).items())
        )
        out["meta"] = meta
    return out


def check_presolve_inputs(
    dataset: dict[str, Any],
    cfg: dict[str, Any],
    days: list[str],
    periods: list[dict[str, Any]],
    pmeta: dict[int, dict[str, Any]],
) -> list[dict[str, Any]]:
    """Pre-CP-SAT deterministic INPUT_ERROR checks (R1, R5, R7, R10, R11, R15)."""
    conflicts: list[dict[str, Any]] = []

    if not periods:
        conflicts.append(
            make_conflict(
                rule_id="CAL-01",
                code="no_usable_periods",
                entity_type="settings",
                entity_id="periods",
                message=(
                    "No usable periods in the configuration. Every configured period is "
                    "excluded — check Timetable Settings."
                ),
                proven=True,
            )
        )
        return conflicts

    policy: domain.CommitteePolicySnapshot | None = cfg.get("committee_policy")
    teacher_profiles: dict[str, dict[str, Any]] = cfg.get("teacher_profiles") or {}
    sessions = dataset.get("sessions") or []
    offerings = dataset.get("offerings") or []
    physics_codes = effective_physics_codes(cfg)
    eligibility = cfg.get("eligibility") or {}
    allowed_by_course = eligibility.get("allowed_by_course") or {}
    blocked_by_course = eligibility.get("blocked_by_course") or {}
    section_rules = eligibility.get("section_rules") or {}

    assigned_teachers: dict[str, int] = defaultdict(int)
    for s in sessions:
        for t in (s.get("teachers") or ([s["teacher"]] if s.get("teacher") else [])):
            clean_t = str(t).strip().upper()
            if clean_t and clean_t not in {"TBA", "FACULTY-PENDING", "PENDING", "NONE", "NULL"}:
                assigned_teachers[clean_t] += 1
    for o in offerings:
        if o.get("pending_faculty_source_rows"):
            continue
        for t in (o.get("teachers") or ()):
            clean_t = str(t).strip().upper()
            if (
                clean_t
                and clean_t not in {"TBA", "FACULTY-PENDING", "PENDING", "NONE", "NULL"}
                and clean_t not in assigned_teachers
            ):
                assigned_teachers[clean_t] = max(1, int(o.get("required_sessions") or 1))

    def eligibility_conflict(
        code: str,
        cohort: str,
        teacher: str,
        reason: str,
        conflict_kind: str | None = None,
    ) -> None:
        context: dict[str, Any] = {
            "teacher": teacher,
            "course_code": code,
            "section": cohort,
        }
        if conflict_kind:
            context["conflict_kind"] = conflict_kind
        conflicts.append(
            make_conflict(
                rule_id="CRS-05",
                code="course_teacher_assignment_blocked",
                entity_type="faculty",
                entity_id=teacher,
                message=reason,
                proven=True,
                suggested_route="/admin/timetable/course-eligibility",
                context=context,
            )
        )

    for offering in offerings:
        code = str(offering.get("code") or "").strip().upper()
        cohort = str(offering.get("cohort") or "").strip()
        cohort_key = normalize_section_label(cohort)
        allowed = set(allowed_by_course.get(code) or ())
        blocked = set(blocked_by_course.get(code) or ())
        fixed_teachers = {
            str(teacher).strip().upper()
            for teacher in (offering.get("teachers") or [])
            if str(teacher).strip().upper()
            not in {"TBA", "FACULTY-PENDING", "PENDING", "NONE", "NULL"}
        }

        for teacher in sorted(fixed_teachers):
            if teacher in blocked:
                eligibility_conflict(
                    code,
                    cohort,
                    teacher,
                    f"Teacher {teacher} is blocked from teaching {code} "
                    f"(assigned to section {cohort}).",
                    conflict_kind="blocked",
                )
            elif allowed and teacher not in allowed:
                eligibility_conflict(
                    code,
                    cohort,
                    teacher,
                    f"Teacher {teacher} is not on the Allowed list for {code} "
                    f"(assigned to section {cohort}).",
                    conflict_kind="not_in_allowlist",
                )

        required_teachers = {
            teacher
            for (teacher, rule_code), rule in section_rules.items()
            if rule_code == code
            and rule.get("mode") == "required"
            and cohort_key in rule.get("sections", set())
        }
        if not required_teachers:
            continue

        if fixed_teachers:
            for teacher in sorted(required_teachers - fixed_teachers):
                eligibility_conflict(
                    code,
                    cohort,
                    teacher,
                    f"Teacher {teacher} must teach {code} in required section "
                    f"{cohort}, but the distribution assigns it to "
                    f"{', '.join(sorted(fixed_teachers))}.",
                )
            continue

        if len(required_teachers) > 1:
            eligibility_conflict(
                code,
                cohort,
                ", ".join(sorted(required_teachers)),
                f"More than one teacher is marked Must Teach {code} in section "
                f"{cohort} ({', '.join(sorted(required_teachers))}); choose one "
                "required teacher for this offering.",
            )
        required_teacher = next(iter(required_teachers))
        if required_teacher in blocked_by_course.get(code, set()):
            eligibility_conflict(
                code,
                cohort,
                required_teacher,
                f"Teacher {required_teacher} is blocked from {code} and "
                f"cannot be required for section {cohort}.",
                conflict_kind="blocked",
            )
        elif required_teacher not in allowed:
            eligibility_conflict(
                code,
                cohort,
                required_teacher,
                f"Teacher {required_teacher} must teach {code} in required "
                f"section {cohort}, but is not marked Allowed for this course.",
                conflict_kind="not_in_allowlist",
            )
        elif required_teacher not in teacher_profiles:
            eligibility_conflict(
                code,
                cohort,
                required_teacher,
                f"Teacher {required_teacher} is required to teach {code} in "
                f"section {cohort}, but is not an active configured faculty member.",
            )

    for code, allowed in sorted(allowed_by_course.items()):
        pending = [
            offering
            for offering in offerings
            if str(offering.get("code") or "").strip().upper() == code
            and not any(
                str(teacher).strip().upper()
                not in {"TBA", "FACULTY-PENDING", "PENDING", "NONE", "NULL"}
                for teacher in (offering.get("teachers") or [])
            )
        ]
        for offering in pending:
            candidates = set(allowed) & set(teacher_profiles)
            candidates -= set(blocked_by_course.get(code) or ())
            if not candidates:
                cohort = str(offering.get("cohort") or "").strip()
                eligibility_conflict(
                    code,
                    cohort,
                    ", ".join(sorted(allowed)),
                    f"No active configured Allowed faculty can be assigned to "
                    f"{code} in section {cohort}. Add an active teacher to the "
                    "Allowed list or assign the course in the distribution.",
                )

    auto_resolve = policy.auto_resolve_undeclared_off_days if policy is not None else True

    # R5: Guest faculty assigned to active sessions must declare non-empty available_slots
    # unless pending-availability handling is set to 'open_until_declared'.
    for ac, profile in sorted(teacher_profiles.items()):
        if not profile.get("is_active", True):
            continue
        if assigned_teachers.get(ac, 0) == 0:
            continue
        emp = str(profile.get("employment_type") or "permanent").strip().lower()
        if emp == "guest":
            avail = profile.get("available_slots") or []
            pending_mode = effective_guest_pending_availability_mode(profile, cfg)
            if len(avail) == 0 and pending_mode != "open_until_declared":
                conflicts.append(
                    make_conflict(
                        rule_id="FAC-02",
                        code="guest_missing_availability",
                        entity_type="faculty",
                        entity_id=ac,
                        message=(
                            f"Guest faculty {ac} has 0 declared available slots but is assigned to "
                            f"{assigned_teachers[ac]} weekly session(s). Undeclared guest availability "
                            f"means zero open slots under strict whitelist mode (declare slots or switch to Open Until Declared)."
                        ),
                        proven=True,
                    )
                )

    # R7 / R6 / Contractual: Scope off-day checks strictly to assigned faculty; support Hybrid R7 auto-resolve
    for ac, profile in sorted(teacher_profiles.items()):
        if not profile.get("is_active", True):
            continue
        if assigned_teachers.get(ac, 0) == 0:
            continue
        emp = str(profile.get("employment_type") or "permanent").strip().lower()
        off_days = [d for d in (profile.get("off_days") or ()) if d in days]
        if emp == "permanent":
            if not (profile.get("explicit_employment_type", False) or policy is not None):
                continue
            allow_three = bool(profile.get("allow_three_off_days", False))
            if len(off_days) > 3 or (len(off_days) == 3 and not allow_three):
                conflicts.append(
                    make_conflict(
                        rule_id="FAC-04",
                        code="permanent_invalid_off_days",
                        entity_type="faculty",
                        entity_id=ac,
                        message=(
                            f"Permanent faculty {ac} has {len(off_days)} configured off-day(s) "
                            f"(allow_three_off_days={allow_three}); the permanent off-day rule (FAC-04) requires 2 off-days or "
                            f"explicit authorization for 3 off-days."
                        ),
                        proven=True,
                    )
                )
            elif len(off_days) in (0, 1) and not auto_resolve:
                conflicts.append(
                    make_conflict(
                        rule_id="FAC-04",
                        code="permanent_invalid_off_days",
                        entity_type="faculty",
                        entity_id=ac,
                        message=(
                            f"Permanent faculty {ac} has {len(off_days)} configured off-day(s) "
                            f"with auto_resolve_undeclared_off_days disabled; the permanent off-day rule (FAC-04) requires 2 declared off-days."
                        ),
                        proven=True,
                    )
                )
        elif emp in ("adjunct", "contractual"):
            if days and set(days) <= set(off_days):
                conflicts.append(
                    make_conflict(
                        rule_id="FAC-03" if emp == "adjunct" else "FAC-08",
                        legacy_rule="R6" if emp == "adjunct" else "R7",
                        code="adjunct_no_teachable_days" if emp == "adjunct" else "contractual_no_teachable_days",
                        entity_type="faculty",
                        entity_id=ac,
                        message=(
                            f"{emp.capitalize()} faculty {ac} has all {len(days)} academic day(s) marked as off-days, "
                            f"leaving 0 teachable days for {assigned_teachers[ac]} assigned session(s)."
                        ),
                        proven=True,
                    )
                )

    # R1: Section weekend overrides validation (when passed via sections list or policy_snapshot)
    for sec in cfg.get("raw_section_overrides") or []:
        if not isinstance(sec, dict):
            continue
        raw_days = sec.get("weekend_override_days") or sec.get("weekend_days")
        if raw_days is not None and not domain.is_valid_consecutive_weekend(raw_days):
            label = f"{sec.get('batch', '?')}-{sec.get('section', '?')}"
            conflicts.append(
                make_conflict(
                    rule_id="SEC-01",
                    code="invalid_section_weekend",
                    entity_type="section",
                    entity_id=label,
                    message=(
                        f"Section {label} declares non-consecutive weekend override {raw_days}; "
                        f"The section weekend rule (SEC-01) requires 2 consecutive weekdays."
                    ),
                    proven=True,
                )
            )

    pidx = [int(p["idx"]) for p in periods]
    blocked = cfg.get("blocked_periods") or {}

    # R10 & R11: Classify lab sessions via single shared `classify_lab_kind`
    offering_by_oid = {o["oid"]: o for o in offerings}
    eee_lab_sessions: list[dict[str, Any]] = []
    physics_sessions: list[dict[str, Any]] = []
    for s in sessions:
        if not s.get("is_lab") or is_teacher_busy_only_session(s, cfg):
            continue
        off = offering_by_oid.get(s["oid"]) or {}
        kind = classify_lab_kind(
            s.get("code", ""),
            off.get("course_dept"),
            physics_lab_course_codes=physics_codes,
            is_physics_lab=bool(off.get("is_physics_lab")),
            room_pool_override=off.get("room_pool_override"),
        )
        if kind == "ecl":
            eee_lab_sessions.append(s)
        elif kind == "physics":
            physics_sessions.append(s)

    if eee_lab_sessions:
        ecl_rooms = resolved_room_pools_detailed(cfg)["ecl_lab"]
        if not ecl_rooms:
            codes = sorted({str(s["code"]).upper() for s in eee_lab_sessions})
            conflicts.append(
                make_conflict(
                    rule_id="RM-03",
                    code="ecl_lab_no_room",
                    entity_type="room",
                    entity_id=", ".join(codes),
                    message=(
                        f"No ECL laboratory room is configured or active for EEE lab course(s) "
                        f"{', '.join(codes)}; EEE labs require an active ECL room (RM-03)."
                    ),
                    proven=True,
                )
            )
        else:
            open_ecl_slots = sum(
                1
                for r in ecl_rooms
                for dname in days
                for p in pidx
                if p not in blocked.get(dname, set()) and room_is_open_at(r, dname, p, pmeta, cfg)
            )
            if open_ecl_slots == 0:
                conflicts.append(
                    make_conflict(
                        rule_id="RM-03",
                        code="ecl_lab_missing_windows",
                        entity_type="room",
                        entity_id=", ".join(ecl_rooms),
                        message=(
                            f"EEE laboratory course(s) require an ECL lab, but active ECL room(s) "
                            f"({', '.join(ecl_rooms)}) have 0 open available_slots (RM-03)."
                        ),
                        proven=True,
                    )
                )

    if physics_sessions:
        phy_rooms = resolved_room_pools_detailed(cfg)["physics_lab"]
        if not phy_rooms:
            codes = sorted({str(s["code"]).upper() for s in physics_sessions})
            conflicts.append(
                make_conflict(
                    rule_id="RM-04",
                    code="physics_lab_no_room",
                    entity_type="room",
                    entity_id=", ".join(codes),
                    message=(
                        f"Physics lab course(s) {', '.join(codes)} require an active room with "
                        f"room_pool_role='physics_lab' (RM-04)."
                    ),
                    proven=True,
                )
            )
        else:
            open_phy_slots = sum(
                1
                for r in phy_rooms
                for dname in days
                for p in pidx
                if p not in blocked.get(dname, set()) and room_is_open_at(r, dname, p, pmeta, cfg)
            )
            if open_phy_slots == 0:
                conflicts.append(
                    make_conflict(
                        rule_id="RM-04",
                        code="physics_lab_missing_windows",
                        entity_type="room",
                        entity_id=", ".join(phy_rooms),
                        message=(
                            f"Physics lab room(s) ({', '.join(phy_rooms)}) have 0 open "
                            f"available_slots for bound Physics lab courses (RM-04)."
                        ),
                        proven=True,
                    )
                )

    return conflicts


TEACHER_BUSY_ONLY_ROOM = "External"


def is_teacher_busy_only_session(session: dict[str, Any], cfg: dict[str, Any]) -> bool:
    """True when a service/external cohort row only blocks its teacher without allocating a room."""
    return bool(session.get("is_service")) and not bool(cfg.get("schedule_external_cohorts", False))


def session_slot_allowed_by_teachers_and_rooms(
    session: dict[str, Any],
    offering: dict[str, Any],
    day_name: str,
    period_idx: int,
    pmeta: dict[int, dict[str, Any]],
    cfg: dict[str, Any],
    physics_codes: set[str],
) -> bool:
    """True if all attached teachers and at least one eligible room permit `(day_name, period_idx)`."""
    teacher_profiles: dict[str, dict[str, Any]] = cfg.get("teacher_profiles") or {}
    teachers = session.get("teachers") or ([session["teacher"]] if session.get("teacher") else [])
    pm = pmeta.get(int(period_idx))

    for t in teachers:
        prof = teacher_profiles.get(str(t).strip().upper())
        if not prof:
            continue
        # Hard Exclusion: Booked / External-dept busy slots (all faculty categories)
        for blk in prof.get("external_blocked_slots") or ():
            if slot_overlaps_window(blk, day_name, period_idx, pm):
                return False
        emp = str(prof.get("employment_type") or "permanent").strip().lower()
        avail = prof.get("available_slots") or ()
        if emp == "guest":
            if avail:
                if not any(slot_within_window(w, day_name, period_idx, pm) for w in avail):
                    return False
            elif effective_guest_pending_availability_mode(prof, cfg) != "open_until_declared":
                return False
        elif avail:
            # Explicit available_slots whitelist declared on contractual/adjunct/permanent faculty
            if not any(slot_within_window(w, day_name, period_idx, pm) for w in avail):
                return False

        # Strict / Exclusive Preferred Window (any faculty category, e.g. SUST MKH/SDR)
        pref_mode = str(prof.get("preferred_slots_mode") or "soft").strip().lower()
        prefs = prof.get("preferred_slots") or ()
        if pref_mode == "strict" and prefs:
            if not any(slot_within_window(w, day_name, period_idx, pm) for w in prefs):
                return False

    # Teacher-busy-only external/service rows only block the CSE teacher's slot
    # without requiring or consuming a physical departmental room.
    if is_teacher_busy_only_session(session, cfg):
        return True

    # Enforce room-level window & headcount availability when rooms are configured
    pool, _ = offering_room_pool(
        offering,
        cfg,
        physics_codes,
        include_cse_lab_overflow=True,
    )
    if pool:
        students = offering.get("students")
        if not any(
            room_is_open_at(r, day_name, period_idx, pmeta, cfg) and room_fits_students(r, students, cfg)
            for r in pool
        ):
            return False

    return True


def compute_theoretical_min_online(
    sessions: list[dict[str, Any]],
    offering_of: dict[int, dict[str, Any]],
    days: list[str],
    pidx: list[int],
    pmeta: dict[int, dict[str, Any]],
    cfg: dict[str, Any],
    physics_codes: set[str],
    online_set: set[int],
) -> tuple[int, int]:
    """Return `(theoretical_min_online, daytime_cse_capacity)` by exact Pigeonhole accounting.

    Counts only non-teacher-busy-only theory & CSE lab sessions against open daytime
    (non-online, non-blocked) theory classrooms (+ CSE labs when overflow is enabled).
    Guaranteed to be a mathematically valid lower bound on `sum(online_vars)`.
    """
    if not online_set:
        return 0, 0
    pools = resolved_room_pools_detailed(cfg)
    theory_rooms = pools["theory"]
    cse_rooms = pools["cse_lab"]
    allow_overflow = effective_allow_theory_in_cse_labs(cfg)
    blocked = cfg.get("blocked_periods") or {}

    daytime_th_cap = 0
    daytime_cse_cap = 0
    for dname in days:
        day_blk = blocked.get(dname, set())
        for p in pidx:
            if p in online_set or p in day_blk:
                continue
            daytime_th_cap += sum(1 for r in theory_rooms if room_is_open_at(r, dname, p, pmeta, cfg))
            daytime_cse_cap += sum(1 for r in cse_rooms if room_is_open_at(r, dname, p, pmeta, cfg))

    theory_count = 0
    cse_lab_count = 0
    for s in sessions:
        if is_teacher_busy_only_session(s, cfg):
            continue
        off = offering_of.get(s["oid"]) or {}
        if s.get("is_lab"):
            kind = classify_lab_kind(
                str(s.get("code") or ""),
                off.get("course_dept"),
                physics_lab_course_codes=physics_codes,
                is_physics_lab=bool(off.get("is_physics_lab")),
                room_pool_override=off.get("room_pool_override"),
            )
            if kind == "cse":
                cse_lab_count += 1
        else:
            theory_count += 1

    if allow_overflow:
        combined_cap = daytime_th_cap + daytime_cse_cap
        lb = max(0, theory_count + cse_lab_count - combined_cap)
        return lb, combined_cap
    lb = max(0, theory_count - daytime_th_cap)
    return lb, daytime_th_cap


def add_policy_constraints(
    *,
    model: cp_model.CpModel,
    x: dict[tuple[int, int, int], cp_model.IntVar],
    slots_for: dict[int, list[tuple[int, int]]],
    sessions: list[dict[str, Any]],
    offerings: list[dict[str, Any]],
    offering_of: dict[int, dict[str, Any]],
    sessions_by_oid: dict[int, list[dict[str, Any]]],
    by_cohort: dict[tuple[str, str], list[dict[str, Any]]],
    by_teacher: dict[str, list[dict[str, Any]]],
    days: list[str],
    pidx: list[int],
    pmeta: dict[int, dict[str, Any]],
    topology: GridTopology,
    cfg: dict[str, Any],
    penalties: list[Any],
    teacher_x: dict[tuple[int, str, int, int], cp_model.IntVar] | None = None,
    teacher_candidates_by_oid: dict[int, list[str]] | None = None,
    teacher_assign_vars: dict[tuple[int, str], cp_model.IntVar] | None = None,
    defer_soft_vars: bool = False,
) -> dict[str, Any]:
    """Attach R1-R15 hard constraints & soft objectives; return metadata for Phase 2 & D6."""
    deferred_soft_builders: list[Any] = []
    soft_attached = False

    def _run_deferred_soft() -> None:
        nonlocal soft_attached
        if soft_attached:
            return
        soft_attached = True
        for fn in deferred_soft_builders:
            fn()
    policy: domain.CommitteePolicySnapshot | None = cfg.get("committee_policy")
    physics_codes = effective_physics_codes(cfg)
    teacher_profiles: dict[str, dict[str, Any]] = cfg.get("teacher_profiles") or {}
    teacher_x = teacher_x or {}
    teacher_candidates_by_oid = teacher_candidates_by_oid or {}
    teacher_assign_vars = teacher_assign_vars or {}

    def teacher_slot_var(session: dict[str, Any], teacher: str, di: int, period: int):
        return teacher_x.get((session["sid"], teacher, di, period))

    def session_teachers(session: dict[str, Any]) -> list[str]:
        return teacher_candidates_by_oid.get(session["oid"]) or (
            session.get("teachers")
            or ([session["teacher"]] if session.get("teacher") else [])
        )

    r13_block_oids: set[int] = set()
    r12_pair_vars: dict[tuple[int, int, int, int], cp_model.IntVar] = {}
    r13_pair_vars: dict[tuple[int, int, int, int], cp_model.IntVar] = {}
    early_conflicts: list[dict[str, Any]] = []

    # Build unified room-pool open counts per (di, p) across all 5 room types
    pools = resolved_room_pools_detailed(cfg)
    tri_pools = tri_semester_room_pools(cfg)
    lab_rooms = pools["lab"]
    ecl_rooms = pools["ecl_lab"]
    physics_rooms = pools["physics_lab"]
    cse_rooms = pools["cse_lab"]
    general_rooms = pools["general"]
    gallery_rooms = pools["gallery"]
    theory_rooms = pools["theory"]
    tri_theory_rooms = tri_pools["theory"]
    tri_cse_rooms = tri_pools["cse_lab"]
    allow_cse_lab_overflow = effective_allow_theory_in_cse_labs(cfg)

    trimester_oids: set[int] = {
        o["oid"]
        for o in offerings
        if is_trimester_section_cohort(o.get("batch"), o.get("section"), cfg)
    }

    for di, dname in enumerate(days):
        for p in pidx:
            open_lab = sum(1 for r in lab_rooms if room_is_open_at(r, dname, p, pmeta, cfg))
            open_th = sum(1 for r in theory_rooms if room_is_open_at(r, dname, p, pmeta, cfg))
            open_gallery = sum(1 for r in gallery_rooms if room_is_open_at(r, dname, p, pmeta, cfg))
            open_ecl = sum(1 for r in ecl_rooms if room_is_open_at(r, dname, p, pmeta, cfg))
            open_cse_rooms = [r for r in cse_rooms if room_is_open_at(r, dname, p, pmeta, cfg)]
            open_cse = len(open_cse_rooms)
            open_phy = sum(1 for r in physics_rooms if room_is_open_at(r, dname, p, pmeta, cfg))
            open_tri_th = sum(1 for r in tri_theory_rooms if room_is_open_at(r, dname, p, pmeta, cfg))
            open_tri_cse = sum(1 for r in tri_cse_rooms if room_is_open_at(r, dname, p, pmeta, cfg))

            lab_terms = []
            eee_terms = []
            cse_terms = []
            tri_cse_terms = []
            phy_terms = []
            gallery_only_terms = []
            tri_theory_terms = []
            strict_theory_terms = []
            cse_theory_overflow_terms = []

            for s in sessions:
                if is_teacher_busy_only_session(s, cfg) or (s["sid"], di, p) not in x:
                    continue
                off = offering_of.get(s["oid"]) or {}
                var = x[(s["sid"], di, p)]
                is_tri = s["oid"] in trimester_oids
                if s["is_lab"]:
                    lab_terms.append(var)
                    kind = classify_lab_kind(
                        s["code"],
                        off.get("course_dept"),
                        physics_lab_course_codes=physics_codes,
                        is_physics_lab=bool(off.get("is_physics_lab")),
                        room_pool_override=off.get("room_pool_override"),
                    )
                    if kind == "physics":
                        phy_terms.append(var)
                    elif kind == "ecl":
                        eee_terms.append(var)
                    else:
                        cse_terms.append(var)
                        if is_tri and tri_cse_rooms:
                            tri_cse_terms.append(var)
                else:
                    override = parse_room_pool_override(off.get("room_pool_override"))
                    if override == "gallery":
                        gallery_only_terms.append(var)
                        strict_theory_terms.append(var)
                    elif is_tri and tri_theory_rooms:
                        # Trimester theory is strictly bound to tri_semester classrooms
                        # (and counted inside strict_theory_terms to satisfy Hall's condition).
                        tri_theory_terms.append(var)
                        strict_theory_terms.append(var)
                    elif (
                        allow_cse_lab_overflow
                        and open_cse > 0
                        and is_cse_theory_overflow_eligible(
                            s["code"],
                            off.get("course_dept"),
                            is_lab=False,
                            room_pool_override=override,
                        )
                        and any(
                            room_fits_students(r, off.get("students"), cfg)
                            for r in open_cse_rooms
                        )
                    ):
                        cse_theory_overflow_terms.append(var)
                    else:
                        strict_theory_terms.append(var)

            if lab_terms:
                model.Add(sum(lab_terms) <= open_lab)
            if eee_terms:
                model.Add(sum(eee_terms) <= open_ecl)
            if cse_terms:
                model.Add(sum(cse_terms) <= open_cse)
            if tri_cse_terms:
                model.Add(sum(tri_cse_terms) <= open_tri_cse)
            if phy_terms:
                model.Add(sum(phy_terms) <= open_phy)
            if gallery_only_terms:
                model.Add(sum(gallery_only_terms) <= open_gallery)
            if tri_theory_terms:
                model.Add(sum(tri_theory_terms) <= open_tri_th)

            all_theory_terms = strict_theory_terms + cse_theory_overflow_terms
            if allow_cse_lab_overflow:
                # Non-CSE theory, gallery-only, and oversized CSE theory never enter CSE labs.
                if strict_theory_terms:
                    model.Add(sum(strict_theory_terms) <= open_th)
                # Strict sessional priority: cse_terms <= open_cse AND combined <= open_cse + open_th,
                # so CSE theory only occupies remaining free CSE lab slots after all CSE labs are placed.
                combined_cse_and_theory = cse_terms + all_theory_terms
                if combined_cse_and_theory:
                    model.Add(sum(combined_cse_and_theory) <= open_cse + open_th)
                # Soft penalty on theory spillover into CSE labs so normal/gallery rooms fill first.
                if cse_theory_overflow_terms and open_cse > 0:
                    def _add_ov(
                        _di: int = di,
                        _p: int = p,
                        _open_cse: int = open_cse,
                        _open_th: int = open_th,
                        _all_th: list[Any] = list(all_theory_terms),
                    ) -> None:
                        ov = model.NewIntVar(0, _open_cse, f"cse_lab_ov_{_di}_{_p}")
                        model.Add(ov >= sum(_all_th) - _open_th)
                        penalties.append(CSE_LAB_OVERFLOW_SOFT_PENALTY * ov)

                    deferred_soft_builders.append(_add_ov)
            else:
                if all_theory_terms:
                    model.Add(sum(all_theory_terms) <= open_th)

    # ── Minimize Friday Classes (strong soft penalty; never breaks feasibility)
    friday_penalty = effective_friday_penalty_weight(cfg)
    if friday_penalty > 0:
        for di, dname in enumerate(days):
            if str(dname).strip().casefold() != "friday":
                continue
            for s in sessions:
                for p in pidx:
                    slot_var = x.get((s["sid"], di, p))
                    if slot_var is not None:
                        penalties.append(friday_penalty * slot_var)

    # ── Per-Faculty Daily Class Load (0–4 normal, 5 worst-case only, hard <= 5, 0 always valid)
    max_faculty_daily = effective_max_faculty_classes_per_day(cfg)
    target_faculty_daily = effective_faculty_target_max_classes_per_day(cfg)
    for t, t_sessions in by_teacher.items():
        tu_key = str(t).strip().upper()
        need_hard = max_faculty_daily is not None and len(t_sessions) > max_faculty_daily
        need_soft = target_faculty_daily is not None and len(t_sessions) > target_faculty_daily
        if not need_hard and not need_soft:
            continue
        for di in range(len(days)):
            day_terms = [
                teacher_slot_var(s, t, di, p)
                for s in t_sessions
                for p in pidx
                if teacher_slot_var(s, t, di, p) is not None
            ]
            if not day_terms:
                continue
            distinct_p = {
                p
                for s in t_sessions
                for p in pidx
                if teacher_slot_var(s, t, di, p) is not None
            }
            day_sum = sum(day_terms)
            if need_hard and len(distinct_p) > max_faculty_daily:
                model.Add(day_sum <= max_faculty_daily)
            if need_soft and len(distinct_p) > target_faculty_daily:
                upper_excess = (
                    max(1, max_faculty_daily - target_faculty_daily)
                    if max_faculty_daily is not None
                    else max(1, len(distinct_p) - target_faculty_daily)
                )

                def _add_fac_over(
                    _tu: str = tu_key,
                    _di: int = di,
                    _upper: int = upper_excess,
                    _target: int = target_faculty_daily,
                    _terms: list[Any] = list(day_terms),
                ) -> None:
                    if _upper == 1:
                        over_target = model.NewBoolVar(f"fac_over_{_target}_{_tu}_{_di}")
                    else:
                        over_target = model.NewIntVar(0, _upper, f"fac_over_{_target}_{_tu}_{_di}")
                    model.Add(over_target >= sum(_terms) - _target)
                    penalties.append(FACULTY_WORST_CASE_FIVE_PENALTY * over_target)

                deferred_soft_builders.append(_add_fac_over)

    # ── R8: Individual faculty preferred & avoided slots (Tiered soft objective) ──
    elig = cfg.get("eligibility") or {}
    elig_prio = elig.get("priority") or {}
    pref_weight_base = policy.faculty_preference_weight if policy is not None else 20

    for s in sessions:
        teachers = session_teachers(s)
        code_u = str(s["code"]).strip().upper()
        for t in teachers:
            tu = str(t).strip().upper()
            prof = teacher_profiles.get(tu) or {}
            prefs = prof.get("preferred_slots") or ()
            pref_mode = str(prof.get("preferred_slots_mode") or "soft").strip().lower()
            avoided = prof.get("avoided_slots") or ()
            if prefs and pref_weight_base > 0:
                for (di, p) in slots_for[s["sid"]]:
                    slot_var = teacher_slot_var(s, t, di, p)
                    if slot_var is None:
                        continue
                    dname = days[di]
                    pm = pmeta.get(p)
                    matched_prio: int | None = None
                    for w in prefs:
                        if slot_within_window(w, dname, p, pm):
                            raw_p = w.get("priority") if isinstance(w, dict) else getattr(w, "priority", None)
                            prio = int(raw_p) if isinstance(raw_p, int) and not isinstance(raw_p, bool) else 1
                            if matched_prio is None or prio < matched_prio:
                                matched_prio = prio
                    if matched_prio is None and pref_mode != "strict":
                        penalties.append(pref_weight_base * slot_var)
                    elif matched_prio is not None and matched_prio > 1:
                        # Lower priority number (1) is preferred over 2, 3...
                        tier_pen = min(pref_weight_base // 2, (matched_prio - 1) * max(1, pref_weight_base // 5))
                        if tier_pen > 0:
                            penalties.append(tier_pen * slot_var)

            if avoided and pref_weight_base > 0:
                for (di, p) in slots_for[s["sid"]]:
                    slot_var = teacher_slot_var(s, t, di, p)
                    if slot_var is None:
                        continue
                    dname = days[di]
                    pm = pmeta.get(p)
                    if any(slot_within_window(w, dname, p, pm) for w in avoided):
                        penalties.append(pref_weight_base * slot_var)

            ep = elig_prio.get((tu, code_u))
            if ep is not None and ep > 1 and s["oid"] not in teacher_candidates_by_oid:
                for (di, p) in slots_for[s["sid"]]:
                    slot_var = teacher_slot_var(s, t, di, p)
                    if slot_var is not None:
                        penalties.append(min(4, ep - 1) * slot_var)

    # ── R9: SUST adjunct compactness (hard gap <= max_gap, soft one-half-day)
    sust_max_gap = policy.sust_adjunct_max_gap if policy is not None else 2
    sust_single_half = policy.sust_adjunct_single_half_day if policy is not None else True
    for t, t_sessions in by_teacher.items():
        tu = str(t).strip().upper()
        prof = teacher_profiles.get(tu) or {}
        if not prof.get("is_sust_adjunct", False):
            continue
        gap_forbid = sust_max_gap + 1
        for di in range(len(days)):
            seq = topology.day_grid_pidx.get(di, [])
            if len(seq) >= gap_forbid + 2:
                occ = []
                for p in seq:
                    terms = [
                        teacher_slot_var(s, t, di, p)
                        for s in t_sessions
                        if teacher_slot_var(s, t, di, p) is not None
                    ]
                    if terms:
                        v = model.NewBoolVar(f"t_occ_{tu}_{di}_{p}")
                        model.Add(v == sum(terms))
                        occ.append(v)
                    else:
                        occ.append(None)
                for i in range(len(seq)):
                    if occ[i] is None:
                        continue
                    for j in range(i + gap_forbid + 1, len(seq)):
                        if occ[j] is None:
                            continue
                        for k in range(i + 1, j - gap_forbid + 1):
                            window = [occ[idx] for idx in range(k, k + gap_forbid) if occ[idx] is not None]
                            # If any middle slot in the window is structurally None (unoccupied), sum(window) is strictly smaller;
                            # all occ[idx] == 0 means occ[i] + occ[j] - sum(window) <= 1 forbids both endpoints being 1.
                            model.Add(occ[i] + occ[j] - sum(window) <= 1)

            if sust_single_half:
                pre_terms = [
                    teacher_slot_var(s, t, di, p)
                    for s in t_sessions
                    for p in topology.pre_break_pidx.get(di, [])
                    if teacher_slot_var(s, t, di, p) is not None
                ]
                post_terms = [
                    teacher_slot_var(s, t, di, p)
                    for s in t_sessions
                    for p in topology.post_break_pidx.get(di, [])
                    if teacher_slot_var(s, t, di, p) is not None
                ]
                if pre_terms and post_terms:
                    pre_used = model.NewBoolVar(f"sust_pre_{tu}_{di}")
                    post_used = model.NewBoolVar(f"sust_post_{tu}_{di}")
                    split_day = model.NewBoolVar(f"sust_split_{tu}_{di}")
                    for term in pre_terms:
                        model.Add(pre_used >= term)
                    model.Add(pre_used <= sum(pre_terms))
                    for term in post_terms:
                        model.Add(post_used >= term)
                    model.Add(post_used <= sum(post_terms))
                    model.Add(split_day >= pre_used + post_used - 1)
                    penalties.append(25 * split_day)

    # ── Hybrid R7: Resolve undeclared/partial Permanent off-days (0 or 1 -> >= 2)
    auto_resolve = policy.auto_resolve_undeclared_off_days if policy is not None else True
    hybrid_off_day_vars: dict[str, dict[int, cp_model.IntVar]] = {}
    if auto_resolve and len(days) >= 5:
        max_teach_days = len(days) - 2
        for t, t_sessions in sorted(by_teacher.items()):
            if not t_sessions:
                continue
            tu = str(t).strip().upper()
            prof = teacher_profiles.get(tu) or {}
            emp = str(prof.get("employment_type") or "permanent").strip().lower()
            if emp != "permanent":
                continue
            declared_set = {d for d in (prof.get("off_days") or ()) if d in days}
            if len(declared_set) not in (0, 1):
                continue

            # Verify mathematical feasibility: teacher's sessions must fit in <= (len(days) - 2) days
            per_day_slot_caps: list[int] = []
            for di, dname in enumerate(days):
                if dname in declared_set:
                    continue
                distinct_periods = {
                    p
                    for s in t_sessions
                    for p in pidx
                    if teacher_slot_var(s, t, di, p) is not None
                }
                day_cap = len(distinct_periods)
                if max_faculty_daily is not None:
                    day_cap = min(day_cap, max_faculty_daily)
                per_day_slot_caps.append(day_cap)
            per_day_slot_caps.sort(reverse=True)
            max_5day_cap = sum(per_day_slot_caps[:max_teach_days])
            is_dynamic_candidate = any(
                (s["oid"], tu) in teacher_assign_vars for s in t_sessions
            )
            if not is_dynamic_candidate and len(t_sessions) > max_5day_cap:
                continue

            pref_days = {
                str(w.get("day") if isinstance(w, dict) else getattr(w, "day", "")).strip()
                for w in (prof.get("preferred_slots") or ())
            }
            ext_days = {
                str(w.get("day") if isinstance(w, dict) else getattr(w, "day", "")).strip()
                for w in (prof.get("external_blocked_slots") or ())
            }
            day_off_map: dict[int, cp_model.IntVar] = {}
            for di, dname in enumerate(days):
                terms = [
                    teacher_slot_var(s, t, di, p)
                    for s in t_sessions
                    for p in pidx
                    if teacher_slot_var(s, t, di, p) is not None
                ]
                t_act = model.NewBoolVar(f"perm_act_{tu}_{di}")
                for t_var in terms:
                    model.Add(t_act >= t_var)
                model.Add(t_act <= (sum(terms) if terms else 0))

                t_off = model.NewBoolVar(f"perm_off_{tu}_{di}")
                model.Add(t_act + t_off <= 1)
                if dname in declared_set:
                    model.Add(t_off == 1)
                else:
                    if dname in pref_days:
                        penalties.append(12 * t_off)
                    if dname in ext_days:
                        penalties.append(6 * t_off)
                    if dname not in ("Friday", "Saturday"):
                        penalties.append(1 * t_off)
                day_off_map[di] = t_off
            model.Add(sum(day_off_map.values()) == 2)
            hybrid_off_day_vars[tu] = day_off_map

    # ── Section Gap Integrity & Daily Class Count Bounds ────────────────────
    # Uses full chronologically ordered daily grid (`day_grid_pidx`) so blocked
    # slots (such as Friday Jummah) count honestly as elapsed empty class periods.
    # Reuses the compact per-period occupancy bools (`len <= 7`) for both gap checks,
    # active-day indicators (`sec_active_vars`), and 2-5/6 daily class bounds.
    gap_cohorts: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
    for s in sessions:
        if s.get("is_service"):
            continue
        for grp in atomic_groups(s["batch"], s["section"]):
            gap_cohorts[grp].append(s)

    max_sec_gap = effective_max_section_internal_gap(cfg)
    gap_forbid_sec = max_sec_gap + 1
    sec_target_min, sec_target_max, sec_hard_max = effective_section_daily_bounds(cfg)
    same_day_ok_cfg = bool(cfg.get("allow_same_day_sessions", False))
    same_day_exempt_cfg = cfg.get("same_day_exempt_courses") or set()
    sec_active_vars: dict[tuple[tuple[str, str], int], cp_model.IntVar] = {}

    for sec, sec_sessions in gap_cohorts.items():
        # Determine whether min >= sec_target_min on all active days is mathematically
        # reachable for this section (respecting single-course same-day bans).
        by_oid_counts: dict[int, int] = defaultdict(int)
        for s in sec_sessions:
            by_oid_counts[s["oid"]] += 1
        min_days_required = 1
        for oid, cnt in by_oid_counts.items():
            off_obj = offering_of.get(oid) or {}
            cr = off_obj.get("credit")
            is_lab = bool(off_obj.get("is_lab"))
            code_u = str(off_obj.get("code") or "").strip().upper()
            is_r13_candidate = is_r13_consecutive_theory_offering(off_obj, cfg)
            is_r12_two_cr = (
                policy is not None
                and is_lab
                and cr is not None
                and abs(float(cr) - 2.0) < 1e-6
            )
            if is_r13_candidate:
                needed_days = 1
            elif is_r12_two_cr:
                needed_days = max(1, cnt - 1)
            elif same_day_ok_cfg or code_u in same_day_exempt_cfg:
                needed_days = 1
            else:
                needed_days = cnt
            if needed_days > min_days_required:
                min_days_required = needed_days

        total_sec_sessions = len(sec_sessions)
        # Compute the true per-day maximum distinct classes this section can hold
        # (respecting single-course same-day bans, R13 consecutive pairs, and R12 2+1 labs).
        oid_needed_days: dict[int, int] = {}
        oid_day_cap_mode: dict[int, str] = {}
        by_oid_sessions: dict[int, list[dict[str, Any]]] = defaultdict(list)
        for s in sec_sessions:
            by_oid_sessions[s["oid"]].append(s)

        for oid, o_sess in by_oid_sessions.items():
            cnt = len(o_sess)
            off_obj = offering_of.get(oid) or {}
            cr = off_obj.get("credit")
            is_lab = bool(off_obj.get("is_lab"))
            code_u = str(off_obj.get("code") or "").strip().upper()
            is_r13_candidate = is_r13_consecutive_theory_offering(off_obj, cfg)
            is_r12_two_cr = (
                policy is not None
                and is_lab
                and cr is not None
                and abs(float(cr) - 2.0) < 1e-6
            )
            if is_r13_candidate:
                oid_needed_days[oid] = 1
                oid_day_cap_mode[oid] = "r13"
            elif is_r12_two_cr:
                oid_needed_days[oid] = max(1, cnt - 1)
                oid_day_cap_mode[oid] = "r12"
            elif same_day_ok_cfg or code_u in same_day_exempt_cfg:
                oid_needed_days[oid] = 1
                oid_day_cap_mode[oid] = "exempt"
            else:
                oid_needed_days[oid] = cnt
                oid_day_cap_mode[oid] = "single"

        day_max_possible: dict[int, int] = {}
        oid_valid_days: dict[int, set[int]] = defaultdict(set)
        for di in range(len(days)):
            seq_di = topology.day_grid_pidx.get(di, [])
            cap_di = 0
            for oid, o_sess in by_oid_sessions.items():
                avail_sids = sum(
                    1
                    for s in o_sess
                    if any((s["sid"], di, p) in x for p in seq_di)
                )
                if avail_sids <= 0:
                    continue
                oid_valid_days[oid].add(di)
                mode_o = oid_day_cap_mode[oid]
                if mode_o == "r13":
                    cap_di += 2 if avail_sids >= 2 else 0
                elif mode_o == "r12":
                    cap_di += min(2, avail_sids)
                elif mode_o == "exempt":
                    cap_di += avail_sids
                else:
                    cap_di += 1
            teachable_cnt = len(topology.day_teachable_pidx.get(di, seq_di))
            day_max_possible[di] = min(cap_di, teachable_cnt)

        all_offerings_have_pairable_days = True
        if sec_target_min > 1:
            for oid, needed_d in oid_needed_days.items():
                pairable_days_for_oid = [
                    di
                    for di in oid_valid_days.get(oid, set())
                    if day_max_possible.get(di, 0) >= sec_target_min
                ]
                if len(pairable_days_for_oid) < needed_d:
                    all_offerings_have_pairable_days = False
                    break

        min_daily_reachable = (
            sec_target_min > 1
            and total_sec_sessions >= sec_target_min * min_days_required
            and all_offerings_have_pairable_days
            and section_daily_minimum_is_attainable(
                [
                    {
                        "oid": oid,
                        "cohort": (offering_of.get(oid) or {}).get("cohort"),
                        "code": str((offering_of.get(oid) or {}).get("code") or ""),
                        "count": len(o_sess),
                        "mode": oid_day_cap_mode[oid],
                        "slots": set(slots_for[o_sess[0]["sid"]]),
                    }
                    for oid, o_sess in by_oid_sessions.items()
                ],
                topology=topology,
                cfg=cfg,
            )
        )
        under_min_weight = (
            SECTION_UNDER_MIN_DAILY_PENALTY
            if min_daily_reachable
            else SECTION_UNDER_MIN_DAILY_SOFT_FALLBACK_PENALTY
        )

        for di in range(len(days)):
            seq = topology.day_grid_pidx.get(di, [])
            occ = []
            occ_by_p: dict[int, cp_model.IntVar] = {}
            for p in seq:
                terms = [x[(s["sid"], di, p)] for s in sec_sessions if (s["sid"], di, p) in x]
                if terms:
                    if len(terms) == 1:
                        v = terms[0]
                    else:
                        v = model.NewBoolVar(f"s_occ_{sec[0]}_{sec[1]}_{di}_{p}")
                        model.Add(v == sum(terms))
                    occ.append(v)
                    occ_by_p[p] = v
                else:
                    occ.append(None)

            daytime_occ_vars: list[cp_model.IntVar] = list(occ_by_p.values())
            extra_occ_vars: list[cp_model.IntVar] = []
            for p in pidx:
                if p in occ_by_p:
                    continue
                terms = [x[(s["sid"], di, p)] for s in sec_sessions if (s["sid"], di, p) in x]
                if terms:
                    if len(terms) == 1:
                        extra_occ_vars.append(terms[0])
                    else:
                        v_extra = model.NewBoolVar(f"s_occ_{sec[0]}_{sec[1]}_{di}_{p}")
                        model.Add(v_extra == sum(terms))
                        extra_occ_vars.append(v_extra)

            all_day_occ_vars: list[cp_model.IntVar] = daytime_occ_vars + extra_occ_vars

            v_act = model.NewBoolVar(f"sec_act_{sec[0]}_{sec[1]}_{di}")
            for o_var in all_day_occ_vars:
                model.Add(v_act >= o_var)
            model.Add(v_act <= (sum(all_day_occ_vars) if all_day_occ_vars else 0))
            sec_active_vars[(sec, di)] = v_act

            if all_day_occ_vars:
                day_sum = sum(all_day_occ_vars)
                if (
                    sec_hard_max is not None
                    and len(all_day_occ_vars) > sec_hard_max
                    and total_sec_sessions > sec_hard_max
                ):
                    model.Add(day_sum <= sec_hard_max)

            if daytime_occ_vars:
                daytime_sum = sum(daytime_occ_vars)
                max_dt_cap = len(daytime_occ_vars)
                if sec_hard_max is not None:
                    max_dt_cap = min(max_dt_cap, sec_hard_max)
                max_dt_cap = min(max_dt_cap, total_sec_sessions)

                # HARD minimum >= 2 classes on every active on-campus day whenever reachable.
                # Uses a native CP-SAT domain hole {0, min..cap} (zero extra BoolVars/implications).
                if min_daily_reachable:
                    if max_dt_cap < sec_target_min or day_max_possible.get(di, 0) < sec_target_min:
                        model.Add(daytime_sum == 0)
                    else:
                        allowed_vals = [0] + list(range(sec_target_min, max_dt_cap + 1))
                        dt_cnt = model.NewIntVarFromDomain(
                            cp_model.Domain.FromValues(allowed_vals),
                            f"sec_dcnt_{sec[0]}_{sec[1]}_{di}",
                        )
                        model.Add(dt_cnt == daytime_sum)
                elif sec_target_min > 1 and total_sec_sessions >= sec_target_min:
                    def _add_shortfall(
                        _sec=sec,
                        _di: int = di,
                        _min: int = sec_target_min,
                        _w: int = under_min_weight,
                        _dt_vars: list[Any] = list(daytime_occ_vars),
                        _v_act=v_act,
                        _has_extra: bool = bool(extra_occ_vars),
                    ) -> None:
                        if _has_extra:
                            va = model.NewBoolVar(f"sec_dact_{_sec[0]}_{_sec[1]}_{_di}")
                            for ov in _dt_vars:
                                model.Add(va >= ov)
                            model.Add(va <= sum(_dt_vars))
                        else:
                            va = _v_act
                        if _min == 2:
                            shortfall = model.NewBoolVar(f"sec_under_{_min}_{_sec[0]}_{_sec[1]}_{_di}")
                        else:
                            shortfall = model.NewIntVar(0, _min - 1, f"sec_under_{_min}_{_sec[0]}_{_sec[1]}_{_di}")
                        model.Add(shortfall >= _min * va - sum(_dt_vars))
                        penalties.append(_w * shortfall)

                    deferred_soft_builders.append(_add_shortfall)

                # Normal ceiling <= 5 classes/day (worst-case 6 strongly avoided unless mandatory)
                if (
                    sec_target_max is not None
                    and len(daytime_occ_vars) > sec_target_max
                    and total_sec_sessions > sec_target_max
                ):
                    cap_over = (
                        max(1, sec_hard_max - sec_target_max)
                        if sec_hard_max is not None
                        else max(1, len(daytime_occ_vars) - sec_target_max)
                    )

                    def _add_over5(
                        _sec=sec,
                        _di: int = di,
                        _tmax: int = sec_target_max,
                        _cap: int = cap_over,
                        _dt_vars: list[Any] = list(daytime_occ_vars),
                    ) -> None:
                        if _cap == 1:
                            over_5 = model.NewBoolVar(f"sec_over_{_tmax}_{_sec[0]}_{_sec[1]}_{_di}")
                        else:
                            over_5 = model.NewIntVar(0, _cap, f"sec_over_{_tmax}_{_sec[0]}_{_sec[1]}_{_di}")
                        model.Add(over_5 >= sum(_dt_vars) - _tmax)
                        penalties.append(SECTION_WORST_CASE_SIX_PENALTY * over_5)

                    deferred_soft_builders.append(_add_over5)

                # Hard maximum daily span <= sec_hard_max (e.g., never occupy both P1 and P7
                # out of 7 slots), and strongly prefer daily span <= sec_target_max (5 slots).
                if sec_hard_max is not None and len(seq) > sec_hard_max:
                    for i in range(len(seq)):
                        if occ[i] is None:
                            continue
                        for j in range(i + sec_hard_max, len(seq)):
                            if occ[j] is None:
                                continue
                            model.Add(occ[i] + occ[j] <= 1)

                if sec_target_max is not None and len(seq) > sec_target_max:
                    span_pairs = [
                        (occ[i], occ[j])
                        for i in range(len(seq))
                        if occ[i] is not None
                        for j in range(i + sec_target_max, len(seq))
                        if occ[j] is not None
                    ]
                    if span_pairs:
                        def _add_span_over(
                            _sec=sec,
                            _di: int = di,
                            _tmax: int = sec_target_max,
                            _pairs: list[tuple[Any, Any]] = span_pairs,
                        ) -> None:
                            span_over = model.NewBoolVar(f"sec_span_over_{_tmax}_{_sec[0]}_{_sec[1]}_{_di}")
                            for oi, oj in _pairs:
                                model.Add(span_over >= oi + oj - 1)
                            penalties.append(SECTION_SPAN_OVER_TARGET_PENALTY * span_over)

                        deferred_soft_builders.append(_add_span_over)

                # Left-to-right (starts at P1) or Right-to-left (ends at P7) edge anchoring:
                # 1-line linear form using daytime_sum <= cap * (occ[0] + occ[-1] + not_edge).
                if len(seq) >= 3 and (occ[0] is not None or occ[-1] is not None):
                    edge_terms = [v for v in (occ[0], occ[-1]) if v is not None]

                    def _add_not_edge(
                        _sec=sec,
                        _di: int = di,
                        _cap: int = len(daytime_occ_vars),
                        _dt_vars: list[Any] = list(daytime_occ_vars),
                        _edges: list[Any] = list(edge_terms),
                    ) -> None:
                        not_edge = model.NewBoolVar(f"sec_mid_{_sec[0]}_{_sec[1]}_{_di}")
                        model.Add(sum(_dt_vars) <= _cap * (sum(_edges) + not_edge))
                        penalties.append(SECTION_NON_EDGE_ANCHORED_PENALTY * not_edge)

                    deferred_soft_builders.append(_add_not_edge)

            if len(seq) < 3:
                continue

            for i in range(len(seq)):
                if occ[i] is None:
                    continue
                for j in range(i + gap_forbid_sec + 1, len(seq)):
                    if occ[j] is None:
                        continue
                    for k in range(i + 1, j - gap_forbid_sec + 1):
                        window = [occ[idx] for idx in range(k, k + gap_forbid_sec) if occ[idx] is not None]
                        model.Add(occ[i] + occ[j] - sum(window) <= 1)

            # Soft penalty for 1-slot internal hole when 1-slot holes are permitted
            if max_sec_gap >= 1:
                for i in range(len(seq) - 2):
                    if occ[i] is None or occ[i + 2] is None:
                        continue
                    hole_w = (
                        SECTION_INTERNAL_HOLE_PENALTY
                        if occ[i + 1] is not None
                        else SECTION_INTERNAL_BLOCKED_HOLE_PENALTY
                    )

                    def _add_hole1(
                        _sec=sec,
                        _di: int = di,
                        _i: int = i,
                        _oi=occ[i],
                        _omid=occ[i + 1],
                        _oi2=occ[i + 2],
                        _hw: int = hole_w,
                    ) -> None:
                        hole = model.NewBoolVar(f"hole1_{_sec[0]}_{_sec[1]}_{_di}_{_i}")
                        mid = _omid if _omid is not None else 0
                        model.Add(hole >= _oi + _oi2 - mid - 1)
                        penalties.append(_hw * hole)

                    deferred_soft_builders.append(_add_hole1)

            # Soft penalty for 2-slot internal hole when max_sec_gap == 2 (baseline mode)
            if max_sec_gap >= 2 and len(seq) >= 4:
                for i in range(len(seq) - 3):
                    if occ[i] is None or occ[i + 3] is None:
                        continue

                    def _add_hole2(
                        _sec=sec,
                        _di: int = di,
                        _i: int = i,
                        _oi=occ[i],
                        _om1=occ[i + 1],
                        _om2=occ[i + 2],
                        _oi3=occ[i + 3],
                    ) -> None:
                        hole2 = model.NewBoolVar(f"hole2_{_sec[0]}_{_sec[1]}_{_di}_{_i}")
                        mid_sum = (_om1 if _om1 is not None else 0) + (_om2 if _om2 is not None else 0)
                        model.Add(hole2 >= _oi + _oi3 - mid_sum - 1)
                        penalties.append(SECTION_INTERNAL_HOLE2_PENALTY * hole2)

                    deferred_soft_builders.append(_add_hole2)

    def _attach_r13_constraints() -> None:
        """Attach R13 (D2) consecutive same-day block for low-credit CSE theory or per-course overrides."""
        for o in offerings:
            oid = o["oid"]
            code = str(o.get("code") or "").strip().upper()
            dept = o.get("course_dept")
            cr = o.get("credit")
            if is_r13_consecutive_theory_offering(o, cfg):
                group = sorted(sessions_by_oid[oid], key=lambda s: s["occurrence"])
                if len(group) != 2:
                    continue
                r13_block_oids.add(oid)
                s0, s1 = group[0], group[1]
                s0_slots = set(slots_for[s0["sid"]])
                s1_slots = set(slots_for[s1["sid"]])
                students = o.get("students")

                block_vars: list[cp_model.IntVar] = []
                for di, dname in enumerate(days):
                    for p_a, p_b in topology.non_break_adj_pairs.get(di, []):
                        if (di, p_a) not in s0_slots or (di, p_b) not in s1_slots:
                            continue
                        if o["oid"] in trimester_oids and tri_theory_rooms:
                            r13_rooms = list(tri_theory_rooms)
                        else:
                            r13_rooms = (
                                list(theory_rooms) + list(cse_rooms)
                                if allow_cse_lab_overflow
                                and is_cse_theory_overflow_eligible(
                                    code,
                                    dept,
                                    is_lab=False,
                                    room_pool_override=o.get("room_pool_override"),
                                )
                                else list(theory_rooms)
                            )
                        has_common_room = any(
                            room_is_open_at(r, dname, p_a, pmeta, cfg)
                            and room_is_open_at(r, dname, p_b, pmeta, cfg)
                            and room_fits_students(r, students, cfg)
                            for r in r13_rooms
                        )
                        if not has_common_room:
                            continue
                        bv = model.NewBoolVar(f"r13_blk_{oid}_{di}_{p_a}_{p_b}")
                        model.Add(x[(s0["sid"], di, p_a)] == 1).OnlyEnforceIf(bv)
                        model.Add(x[(s1["sid"], di, p_b)] == 1).OnlyEnforceIf(bv)
                        r13_pair_vars[(oid, di, p_a, p_b)] = bv
                        block_vars.append(bv)

                if not block_vars:
                    early_conflicts.append(
                        make_conflict(
                            rule_id="CRS-02",
                            code="r13_no_consecutive_slot_pair",
                            entity_type="course",
                            entity_id=f"{o['cohort']} {code}",
                            message=(
                                f"{code} ({o['cohort']}, {cr if cr is not None else '?'} cr theory) has no valid 2-slot "
                                f"non-break-crossing same-day consecutive pair with a common theory room."
                            ),
                            proven=True,
                        )
                    )
                else:
                    model.AddExactlyOne(block_vars)

    if policy is None:
        _attach_r13_constraints()
        if not defer_soft_vars:
            _run_deferred_soft()
        return {
            "r13_block_oids": r13_block_oids,
            "r12_pair_vars": r12_pair_vars,
            "r13_pair_vars": r13_pair_vars,
            "early_conflicts": early_conflicts,
            "r6_adjunct_info": {},
            "hybrid_off_day_vars": hybrid_off_day_vars,
            "sec_active_vars": sec_active_vars,
            "attach_soft_objectives": _run_deferred_soft,
        }

    # ── R1 & R2 (D1): Independent Section Weekends & Batch Off-Day Fairness ─
    non_service_by_cohort: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
    for s in sessions:
        if s.get("is_service"):
            continue
        for grp in atomic_groups(s["batch"], s["section"]):
            if grp[1]:  # atomic section
                non_service_by_cohort[grp].append(s)

    override_map: dict[tuple[str, str], tuple[str, str]] = {
        (ov.batch.strip(), ov.section.strip().upper()): ov.weekend_days
        for ov in policy.section_weekend_overrides
    }
    for sec in cfg.get("raw_section_overrides") or []:
        if isinstance(sec, dict) and sec.get("is_active", True):
            raw_wd = sec.get("weekend_override_days") or sec.get("weekend_days")
            if raw_wd and domain.is_valid_consecutive_weekend(raw_wd):
                key = (str(sec.get("batch") or "").strip(), str(sec.get("section") or "").strip().upper())
                override_map.setdefault(key, (str(raw_wd[0]).strip(), str(raw_wd[1]).strip()))

    day_index = {d: i for i, d in enumerate(days)}
    for sec, sec_sessions in non_service_by_cohort.items():
        for di in range(len(days)):
            if (sec, di) not in sec_active_vars:
                v = model.NewBoolVar(f"sec_act_{sec[0]}_{sec[1]}_{di}")
                terms = [x[(s["sid"], di, p)] for s in sec_sessions for p in pidx if (s["sid"], di, p) in x]
                for t_var in terms:
                    model.Add(v >= t_var)
                model.Add(v <= (sum(terms) if terms else 0))
                sec_active_vars[(sec, di)] = v

        ov_days = override_map.get((sec[0], sec[1].upper()))
        if ov_days is not None and len(days) == 7:
            for dname in ov_days:
                if dname in day_index:
                    model.Add(sec_active_vars[(sec, day_index[dname])] == 0)
        elif len(days) == 7:
            wk_vars: list[cp_model.IntVar] = []
            def_d0, def_d1 = policy.default_section_weekend
            for k in range(7):
                d_a = k
                d_b = (k + 1) % 7
                wkv = model.NewBoolVar(f"wk_{sec[0]}_{sec[1]}_{k}")
                model.Add(sec_active_vars[(sec, d_a)] == 0).OnlyEnforceIf(wkv)
                model.Add(sec_active_vars[(sec, d_b)] == 0).OnlyEnforceIf(wkv)
                wk_vars.append(wkv)
                pair_names = {days[d_a], days[d_b]}
                if pair_names == {def_d0, def_d1}:
                    penalties.append(2 * (1 - wkv))
            model.AddExactlyOne(wk_vars)

    # R2: Batch max-min off-day spread <= batch_max_off_day_spread
    if len(days) == 7:
        by_batch: dict[str, list[tuple[str, str]]] = defaultdict(list)
        for sec in non_service_by_cohort:
            by_batch[sec[0]].append(sec)
        for batch_id, secs in by_batch.items():
            if len(secs) < 2:
                continue
            off_vars = []
            for sec in secs:
                ov = model.NewIntVar(0, 7, f"off_cnt_{batch_id}_{sec[1]}")
                model.Add(ov == 7 - sum(sec_active_vars[(sec, di)] for di in range(7)))
                off_vars.append(ov)
            mx = model.NewIntVar(0, 7, f"max_off_{batch_id}")
            mn = model.NewIntVar(0, 7, f"min_off_{batch_id}")
            model.AddMaxEquality(mx, off_vars)
            model.AddMinEquality(mn, off_vars)
            model.Add(mx - mn <= policy.batch_max_off_day_spread)

    # (R3 section gap integrity is enforced universally above via `gap_cohorts` & `day_grid_pidx`)

    # ── R6 (D4): Adjunct distinct-course workload span ─────────────────────
    adjunct_info: dict[str, dict[str, Any]] = {}
    strict_adjunct = bool(cfg.get("strict_adjunct_day_bands", False))
    bands = policy.adjunct_day_bands
    for t, t_sessions in by_teacher.items():
        tu = str(t).strip().upper()
        prof = teacher_profiles.get(tu) or {}
        if str(prof.get("employment_type") or "permanent").strip().lower() != "adjunct":
            continue
        code_offerings: dict[str, set[int]] = defaultdict(set)
        for session in t_sessions:
            code = str(session.get("code") or "").strip().upper()
            if code:
                code_offerings[code].add(session["oid"])

        course_vars: list[cp_model.IntVar] = []
        dynamic_course_assignment = False
        distinct_codes = sorted(code_offerings)
        for code in distinct_codes:
            fixed_for_teacher = any(
                oid not in teacher_candidates_by_oid
                and any(
                    t in session_teachers(session)
                    for session in sessions_by_oid.get(oid, [])
                )
                for oid in code_offerings[code]
            )
            assignment_terms = [
                teacher_assign_vars[(oid, t)]
                for oid in code_offerings[code]
                if (oid, t) in teacher_assign_vars
            ]
            if fixed_for_teacher:
                course_vars.append(model.NewIntVar(1, 1, f"adj_course_{tu}_{code}"))
            elif assignment_terms:
                dynamic_course_assignment = True
                course_var = model.NewBoolVar(f"adj_course_{tu}_{code}")
                for assignment in assignment_terms:
                    model.Add(course_var >= assignment)
                model.Add(course_var <= sum(assignment_terms))
                course_vars.append(course_var)

        course_count = model.NewIntVar(
            0, len(course_vars), f"adj_course_count_{tu}"
        )
        model.Add(course_count == sum(course_vars))
        adjunct_info[tu] = {
            "distinct_courses": distinct_codes,
            "target_band": None,
            "dynamic_course_assignment": dynamic_course_assignment,
        }
        category_bands = (
            (2, (1, bands.two_courses_max_days)),
            (3, (bands.three_courses_min_days, bands.three_courses_max_days)),
            (4, (bands.four_plus_courses_min_days, bands.four_plus_courses_max_days)),
        )
        category_vars: list[tuple[cp_model.IntVar, tuple[int, int]]] = []
        for count, band in category_bands:
            category = model.NewBoolVar(f"adj_count_{tu}_{count}")
            if count == 4:
                model.Add(course_count >= 4).OnlyEnforceIf(category)
                model.Add(course_count <= 3).OnlyEnforceIf(category.Not())
            else:
                model.Add(course_count == count).OnlyEnforceIf(category)
                model.Add(course_count != count).OnlyEnforceIf(category.Not())
            category_vars.append((category, band))
        if not dynamic_course_assignment:
            static_count = len(distinct_codes)
            static_band = next(
                (band for count, band in category_bands
                 if (static_count == count if count < 4 else static_count >= 4)),
                None,
            )
            adjunct_info[tu]["target_band"] = static_band

        day_used = []
        for di in range(len(days)):
            terms = [
                teacher_slot_var(s, t, di, p)
                for s in t_sessions
                for p in pidx
                if teacher_slot_var(s, t, di, p) is not None
            ]
            du = model.NewBoolVar(f"adj_du_{tu}_{di}")
            for t_var in terms:
                model.Add(du >= t_var)
            model.Add(du <= (sum(terms) if terms else 0))
            day_used.append(du)

        active_days = model.NewIntVar(0, len(days), f"adj_days_{tu}")
        model.Add(active_days == sum(day_used))
        for category, (lo, hi) in category_vars:
            if strict_adjunct:
                model.Add(active_days >= lo).OnlyEnforceIf(category)
                model.Add(active_days <= hi).OnlyEnforceIf(category)
            else:
                under = model.NewIntVar(0, len(days), f"adj_under_{tu}_{lo}_{hi}")
                over = model.NewIntVar(0, len(days), f"adj_over_{tu}_{lo}_{hi}")
                model.Add(under >= lo - active_days).OnlyEnforceIf(category)
                model.Add(over >= active_days - hi).OnlyEnforceIf(category)
                model.Add(under <= len(days) * category)
                model.Add(over <= len(days) * category)
                penalties.append(40 * (under + over))

    # ── R13 (D2): Configurable low-credit CSE theory & per-course consecutive same-day block
    _attach_r13_constraints()

    # ── R12 (D5): 2-credit sessional 2+1 pattern & break-crossing gate ─────
    for o in offerings:
        oid = o["oid"]
        if not o.get("is_lab") or o.get("credit") is None or abs(float(o["credit"]) - 2.0) >= 1e-6:
            continue
        group = sorted(sessions_by_oid[oid], key=lambda s: s["occurrence"])
        if len(group) < 3:
            continue
        pool, _ = offering_room_pool(o, cfg, physics_codes)
        students = o.get("students")

        all_pair_vars: list[cp_model.IntVar] = []
        for di, dname in enumerate(days):
            candidate_pairs = list(topology.non_break_adj_pairs.get(di, []))
            if policy.allow_sessional_across_break:
                candidate_pairs.extend(topology.break_adj_pairs.get(di, []))

            day_pair_vars: list[cp_model.IntVar] = []
            for p_a, p_b in candidate_pairs:
                terms_a = [x[(s["sid"], di, p_a)] for s in group if (s["sid"], di, p_a) in x]
                terms_b = [x[(s["sid"], di, p_b)] for s in group if (s["sid"], di, p_b) in x]
                if not terms_a or not terms_b:
                    continue
                has_common_lab = any(
                    room_is_open_at(r, dname, p_a, pmeta, cfg)
                    and room_is_open_at(r, dname, p_b, pmeta, cfg)
                    and room_fits_students(r, students, cfg)
                    for r in pool
                )
                if not has_common_lab:
                    continue
                pv = model.NewBoolVar(f"r12_pair_{oid}_{di}_{p_a}_{p_b}")
                model.Add(sum(terms_a) == 1).OnlyEnforceIf(pv)
                model.Add(sum(terms_b) == 1).OnlyEnforceIf(pv)
                r12_pair_vars[(oid, di, p_a, p_b)] = pv
                day_pair_vars.append(pv)
                all_pair_vars.append(pv)

            day_terms = [
                x[(s["sid"], di, p)]
                for s in group
                for p in pidx
                if (s["sid"], di, p) in x
            ]
            if day_terms:
                model.Add(sum(day_terms) <= 1 + sum(day_pair_vars))

        if all_pair_vars:
            model.Add(sum(all_pair_vars) <= 1)
            penalties.append(30 * (1 - sum(all_pair_vars)))

    if not defer_soft_vars:
        _run_deferred_soft()

    return {
        "r13_block_oids": r13_block_oids,
        "r12_pair_vars": r12_pair_vars,
        "r13_pair_vars": r13_pair_vars,
        "early_conflicts": early_conflicts,
        "r6_adjunct_info": adjunct_info,
        "hybrid_off_day_vars": hybrid_off_day_vars,
        "sec_active_vars": sec_active_vars,
        "attach_soft_objectives": _run_deferred_soft,
    }


def diagnose_infeasibility(
    *,
    raw_status: str,
    termination_reason: str,
    sessions: list[dict[str, Any]],
    offerings: list[dict[str, Any]],
    offering_of: dict[int, dict[str, Any]],
    slots_for: dict[int, list[tuple[int, int]]],
    days: list[str],
    pidx: list[int],
    pmeta: dict[int, dict[str, Any]],
    cfg: dict[str, Any],
    early_conflicts: list[dict[str, Any]],
) -> tuple[str, list[dict[str, Any]]]:
    """Build structured D6 conflict list + concise summary without suggesting silent relaxation."""
    conflicts: list[dict[str, Any]] = list(early_conflicts)
    physics_codes = effective_physics_codes(cfg)

    def _teachers_of(s: dict[str, Any]) -> list[str]:
        return s.get("teachers") or ([s["teacher"]] if s.get("teacher") else [])

    # 1. Proven teacher pigeonhole deficit & max-5/day faculty daily cap deficit
    t_load: dict[str, int] = defaultdict(int)
    t_cap: dict[str, set[tuple[int, int]]] = defaultdict(set)
    for s in sessions:
        for t in _teachers_of(s):
            t_load[t] += 1
            t_cap[t].update(slots_for.get(s["sid"], []))

    over_teachers = sorted(
        ((t, t_load[t], len(t_cap[t])) for t in t_load if t_load[t] > len(t_cap[t])),
        key=lambda r: r[1] - r[2],
        reverse=True,
    )
    over_teacher_set = {t for t, _, _ in over_teachers}
    for t, need, cap in over_teachers[:5]:
        prof = (cfg.get("teacher_profiles") or {}).get(str(t).strip().upper()) or {}
        if str(prof.get("preferred_slots_mode") or "soft").lower() == "strict" and prof.get("preferred_slots"):
            rule_id = "FAC-05"
        elif prof.get("employment_type") == "guest":
            rule_id = "FAC-02"
        elif prof.get("external_blocked_slots"):
            rule_id = "FAC-01"
        else:
            rule_id = "FAC-04"
        conflicts.append(
            make_conflict(
                rule_id=rule_id,
                code="teacher_slot_deficit",
                entity_type="faculty",
                entity_id=t,
                message=f"Teacher {t} needs {need} weekly session(s) but only has {cap} usable (day, period) slot(s).",
                proven=True,
            )
        )

    max_faculty_daily = effective_max_faculty_classes_per_day(cfg)
    policy_obj: domain.CommitteePolicySnapshot | None = cfg.get("committee_policy")
    if max_faculty_daily is not None:
        daily_cap_over: list[tuple[str, int, int, int]] = []
        for t, need in sorted(t_load.items()):
            if t in over_teacher_set:
                continue
            per_day_counts: dict[int, int] = defaultdict(int)
            for di, _p in t_cap[t]:
                per_day_counts[di] += 1
            active_days = len(per_day_counts)
            day_caps = sorted(
                (min(cnt, max_faculty_daily) for cnt in per_day_counts.values()),
                reverse=True,
            )
            prof = (cfg.get("teacher_profiles") or {}).get(str(t).strip().upper()) or {}
            emp = str(prof.get("employment_type") or "permanent").strip().lower()
            declared_off = [d for d in (prof.get("off_days") or ()) if d in days]
            max_teach_days = active_days
            if emp == "permanent" and len(days) >= 5 and (policy_obj is not None or prof.get("explicit_employment_type")):
                req_off = 3 if (len(declared_off) == 3 and prof.get("allow_three_off_days")) else 2
                max_teach_days = min(active_days, max(0, len(days) - req_off))
            effective_cap = sum(day_caps[:max_teach_days])
            if need > effective_cap:
                daily_cap_over.append((t, need, effective_cap, max_teach_days))

        daily_cap_over.sort(key=lambda item: item[1] - item[2], reverse=True)
        for t, need, eff_cap, eff_days in daily_cap_over[:5]:
            conflicts.append(
                make_conflict(
                    rule_id="FAC-07",
                    code="faculty_daily_cap_exceeded",
                    entity_type="faculty",
                    entity_id=t,
                    message=(
                        f"Teacher {t} has {need} weekly session(s), which exceeds the max "
                        f"{max_faculty_daily} classes/day cap across {eff_days} available teaching "
                        f"day(s) (maximum capacity: {eff_cap} sessions). Reduce load or open another day."
                    ),
                    proven=True,
                )
            )

    # 2. Proven atomic section pigeonhole deficit & section daily cap deficit (<= 6 worst-case)
    sec_load: dict[tuple[str, str], int] = defaultdict(int)
    sec_cap: dict[tuple[str, str], set[tuple[int, int]]] = defaultdict(set)
    sec_non_service_load: dict[tuple[str, str], int] = defaultdict(int)
    sec_non_service_cap: dict[tuple[str, str], set[tuple[int, int]]] = defaultdict(set)
    for s in sessions:
        for grp in atomic_groups(s["batch"], s["section"]):
            sec_load[grp] += 1
            sec_cap[grp].update(slots_for.get(s["sid"], []))
            if not s.get("is_service"):
                sec_non_service_load[grp] += 1
                sec_non_service_cap[grp].update(slots_for.get(s["sid"], []))
    over_sec_set: set[tuple[str, str]] = set()
    for grp, need in sorted(sec_load.items()):
        cap = len(sec_cap[grp])
        if need > cap:
            over_sec_set.add(grp)
            label = f"{grp[0]}-{grp[1]}" if grp[1] else grp[0]
            conflicts.append(
                make_conflict(
                    rule_id="SEC-01",
                    code="section_slot_deficit",
                    entity_type="section",
                    entity_id=label,
                    message=f"Section {label} needs {need} weekly session(s) but only has {cap} usable slot(s).",
                    proven=True,
                )
            )

    _sec_tmin, _sec_tmax, sec_hard_max = effective_section_daily_bounds(cfg)
    if sec_hard_max is not None:
        for grp, need in sorted(sec_non_service_load.items()):
            if grp in over_sec_set:
                continue
            per_day_counts: dict[int, int] = defaultdict(int)
            for di, _p in sec_non_service_cap[grp]:
                per_day_counts[di] += 1
            active_days = len(per_day_counts)
            max_active_days = active_days
            if policy_obj is not None and len(days) == 7 and grp[1]:
                max_active_days = min(active_days, 5)
            day_caps = sorted(
                (min(cnt, sec_hard_max) for cnt in per_day_counts.values()),
                reverse=True,
            )
            effective_cap = sum(day_caps[:max_active_days])
            if need > effective_cap:
                label = f"{grp[0]}-{grp[1]}" if grp[1] else grp[0]
                conflicts.append(
                    make_conflict(
                        rule_id="SEC-04",
                        code="section_daily_cap_exceeded",
                        entity_type="section",
                        entity_id=label,
                        message=(
                            f"Section {label} needs {need} weekly session(s), which exceeds the "
                            f"worst-case max {sec_hard_max} classes/day ceiling across "
                            f"{max_active_days} active teaching day(s) (capacity: {effective_cap})."
                        ),
                        proven=True,
                    )
                )

    # 3. Proven room pool deficit across all 5 room types (R10/R11/R14)
    pools = resolved_room_pools_detailed(cfg)
    ecl_rooms = pools["ecl_lab"]
    phy_rooms = pools["physics_lab"]
    cse_rooms = pools["cse_lab"]
    gallery_rooms = pools["gallery"]
    theory_rooms = pools["theory"]
    allow_overflow = effective_allow_theory_in_cse_labs(cfg)

    def _pool_cap(pool: list[str]) -> int:
        return sum(
            1
            for r in pool
            for di, dname in enumerate(days)
            for p in pidx
            if p not in (cfg.get("blocked_periods") or {}).get(dname, set())
            and room_is_open_at(r, dname, p, pmeta, cfg)
        )

    eee_labs = []
    cse_labs = []
    phy_labs = []
    gallery_only = []
    th_sess = []
    for s in sessions:
        if is_teacher_busy_only_session(s, cfg):
            continue
        off = offering_of.get(s["oid"]) or {}
        if s["is_lab"]:
            kind = classify_lab_kind(
                s["code"],
                off.get("course_dept"),
                physics_lab_course_codes=physics_codes,
                is_physics_lab=bool(off.get("is_physics_lab")),
                room_pool_override=off.get("room_pool_override"),
            )
            if kind == "physics":
                phy_labs.append(s)
            elif kind == "ecl":
                eee_labs.append(s)
            else:
                cse_labs.append(s)
        else:
            if parse_room_pool_override(off.get("room_pool_override")) == "gallery":
                gallery_only.append(s)
            th_sess.append(s)

    if eee_labs and (not ecl_rooms or len(eee_labs) > _pool_cap(ecl_rooms)):
        conflicts.append(
            make_conflict(
                rule_id="RM-03",
                code="ecl_lab_capacity_deficit",
                entity_type="room",
                entity_id=", ".join(ecl_rooms) or "ECL",
                message=(
                    "No ECL laboratory rooms are configured or available, but EEE laboratory courses require ECL rooms."
                    if not ecl_rooms
                    else f"EEE labs need {len(eee_labs)} weekly slot(s), exceeding ECL room capacity ({_pool_cap(ecl_rooms)})."
                ),
                proven=True,
            )
        )
    if cse_labs and (not cse_rooms or len(cse_labs) > _pool_cap(cse_rooms)):
        conflicts.append(
            make_conflict(
                rule_id="RM-05",
                code="cse_lab_capacity_deficit",
                entity_type="room",
                entity_id=", ".join(cse_rooms) or "CSE-LAB",
                message=(
                    "No CSE laboratory rooms are configured or available, but CSE laboratory courses require CSE rooms."
                    if not cse_rooms
                    else f"CSE labs need {len(cse_labs)} weekly slot(s), exceeding CSE lab capacity ({_pool_cap(cse_rooms)})."
                ),
                proven=True,
            )
        )
    if phy_labs and (not phy_rooms or len(phy_labs) > _pool_cap(phy_rooms)):
        conflicts.append(
            make_conflict(
                rule_id="RM-04",
                code="physics_lab_capacity_deficit",
                entity_type="room",
                entity_id=", ".join(phy_rooms) or "PHY-LAB",
                message=(
                    f"Physics lab course(s) need {len(phy_labs)} weekly slot(s), exceeding Physics lab room capacity ({_pool_cap(phy_rooms)})."
                ),
                proven=True,
            )
        )
    if gallery_only and (not gallery_rooms or len(gallery_only) > _pool_cap(gallery_rooms)):
        conflicts.append(
            make_conflict(
                rule_id="RM-05",
                code="gallery_room_capacity_deficit",
                entity_type="room",
                entity_id=", ".join(gallery_rooms) or "GALLERY",
                message=(
                    "No gallery rooms are configured or available for gallery-assigned courses."
                    if not gallery_rooms
                    else f"Gallery-assigned courses need {len(gallery_only)} weekly slot(s), exceeding gallery room capacity ({_pool_cap(gallery_rooms)})."
                ),
                proven=True,
            )
        )
    effective_th_cap = _pool_cap(theory_rooms) + (
        max(0, _pool_cap(cse_rooms) - len(cse_labs)) if allow_overflow else 0
    )
    if th_sess and (
        (not theory_rooms and not (allow_overflow and cse_rooms))
        or len(th_sess) > effective_th_cap
    ):
        conflicts.append(
            make_conflict(
                rule_id="RM-05",
                code="theory_room_capacity_deficit",
                entity_type="room",
                entity_id=", ".join(theory_rooms[:4]) or "THEORY",
                message=(
                    "No theory rooms are configured or available for scheduled theory courses."
                    if not theory_rooms and not (allow_overflow and cse_rooms)
                    else f"Theory courses need {len(th_sess)} weekly slot(s), exceeding available theory room capacity ({effective_th_cap})."
                ),
                proven=True,
            )
        )

    # 4. If CP-SAT proved infeasibility / timed out across interacting rules without a single proven deficit,
    #    emit heuristic diagnostic hints explicitly marked `proven=False` (D6).
    if not conflicts:
        if termination_reason == "time_limit_no_incumbent":
            conflicts.append(
                make_conflict(
                    rule_id="GOV-02",
                    code="solver_time_limit_exhausted",
                    entity_type="policy",
                    entity_id="time_limit_s",
                    message=(
                        "Solver reached its time limit before finding a valid schedule. "
                        "Raise the solver time budget or review tight policy constraints."
                    ),
                    severity="blocker",
                    proven=False,
                )
            )
        else:
            conflicts.append(
                make_conflict(
                    rule_id="GOV-02",
                    code="interacting_constraints_conflict",
                    entity_type="policy",
                    entity_id="committee_policy",
                    message=(
                        "No feasible timetable satisfies all hard constraints simultaneously "
                        "(interacting faculty availability, section weekend/gap rules, room pools, "
                        "or course distribution counts). Review Faculty, Rooms, and Section Policies."
                    ),
                    severity="blocker",
                    proven=False,
                )
            )

    lines = [f"No feasible timetable (status={raw_status}, reason={termination_reason})."]
    if over_teachers:
        lines.append("Over-committed teachers (sessions needed vs slots free):")
        lines.extend(
            f"  - {t}: needs {need}, has {cap} usable (day,period) slots"
            for t, need, cap in over_teachers[:5]
        )
    else:
        for c in conflicts[:4]:
            lines.append(f"  - [{c.get('rule_id') or c['rule']}] {c['message']}")

    return "\n".join(lines), conflicts


def validate_policy_compliance(
    *,
    dataset: dict[str, Any],
    cfg: dict[str, Any],
    all_rows: list[dict[str, Any]],
    days: list[str],
    pmeta: dict[int, dict[str, Any]],
    topology: GridTopology,
    resolved_off_days_by_teacher: dict[str, list[str]] | None = None,
) -> dict[str, Any]:
    """Independent post-placement validation of R1-R15 hard rules + soft metrics."""
    policy: domain.CommitteePolicySnapshot | None = cfg.get("committee_policy")
    physics_codes = effective_physics_codes(cfg)
    teacher_profiles: dict[str, dict[str, Any]] = cfg.get("teacher_profiles") or {}
    offerings = dataset.get("offerings") or []
    offering_of = {o["oid"]: o for o in offerings}
    required_by_cc = {(o["cohort"], o["code"]): o for o in offerings}
    aliases = cfg.get("room_aliases") or {}

    violations: dict[str, int] = defaultdict(int)
    details: dict[str, list[dict[str, Any]]] = defaultdict(list)

    def _record_violation(key: str, detail: dict[str, Any]) -> None:
        violations[key] += 1
        if len(details[key]) < 50:
            details[key].append(detail)

    # ── Independent R4, R5, R10, R11 checks (active whenever extended fields or policy exist)
    for r in all_rows:
        cohort = f"{r['batch']}-{r['section']}" if r.get("section") else str(r["batch"])
        offering = required_by_cc.get((cohort, r["subject_code"])) or {}
        dname = str(r["day"])
        pidx_val = int(r["period"]) if r.get("period") is not None else None
        pm = pmeta.get(pidx_val) if pidx_val is not None else None
        assigned = r.get("teachers") or ([r["teacher_code"]] if r.get("teacher_code") else [])

        for t in assigned:
            tu = str(t).strip().upper()
            prof = teacher_profiles.get(tu) or {}
            if pidx_val is not None:
                for blk in prof.get("external_blocked_slots") or ():
                    if slot_overlaps_window(blk, dname, pidx_val, pm):
                        _record_violation(
                            "r4_external_block_violations",
                            {"teacher": tu, "code": r["subject_code"], "cohort": cohort, "day": dname, "period": pidx_val},
                        )
                emp = str(prof.get("employment_type") or "").lower()
                avail = prof.get("available_slots") or ()
                if emp == "guest":
                    if avail:
                        if not any(slot_within_window(w, dname, pidx_val, pm) for w in avail):
                            _record_violation(
                                "r5_guest_availability_violations",
                                {"teacher": tu, "code": r["subject_code"], "cohort": cohort, "day": dname, "period": pidx_val},
                            )
                    elif effective_guest_pending_availability_mode(prof, cfg) != "open_until_declared":
                        _record_violation(
                            "r5_guest_availability_violations",
                            {"teacher": tu, "code": r["subject_code"], "cohort": cohort, "day": dname, "period": pidx_val},
                        )
                elif avail:
                    if not any(slot_within_window(w, dname, pidx_val, pm) for w in avail):
                        _record_violation(
                            "r5_guest_availability_violations",
                            {"teacher": tu, "code": r["subject_code"], "cohort": cohort, "day": dname, "period": pidx_val},
                        )

                pref_mode = str(prof.get("preferred_slots_mode") or "soft").strip().lower()
                prefs = prof.get("preferred_slots") or ()
                if pref_mode == "strict" and prefs:
                    if not any(slot_within_window(w, dname, pidx_val, pm) for w in prefs):
                        _record_violation(
                            "r8_strict_window_violations",
                            {"teacher": tu, "code": r["subject_code"], "cohort": cohort, "day": dname, "period": pidx_val},
                        )

        room = str(r.get("room") or "")
        if room and room != "TBA" and room != TEACHER_BUSY_ONLY_ROOM:
            phys = room_key(room, aliases)
            meta = next(
                (m for k, m in (cfg.get("room_metadata") or {}).items() if room_key(k, aliases) == phys),
                {},
            )
            room_role = classify_room_pool_role(meta or room, aliases)
            if pidx_val is not None and meta:
                if not room_is_open_at(room, dname, pidx_val, pmeta, cfg):
                    if room_role == "physics_lab":
                        rule_key = "r11_physics_lab_violations"
                    elif room_role == "ecl_lab":
                        rule_key = "r10_ecl_window_violations"
                    else:
                        rule_key = "r14_room_window_violations"
                    _record_violation(
                        rule_key,
                        {"room": room, "room_pool_role": room_role, "code": r["subject_code"], "cohort": cohort, "day": dname, "period": pidx_val},
                    )
            if r.get("is_lab") and (
                is_physics_lab_course(r["subject_code"], physics_codes) or offering.get("is_physics_lab")
            ):
                if room_role != "physics_lab":
                    _record_violation(
                        "r11_physics_lab_violations",
                        {"room": room, "code": r["subject_code"], "cohort": cohort, "reason": "Must use physics_lab room"},
                    )

    # ── Per-Faculty Daily Class Load (0–4 normal, 5 worst-case, hard <= 5) & R9 SUST gap
    max_faculty_daily = effective_max_faculty_classes_per_day(cfg)
    target_faculty_daily = effective_faculty_target_max_classes_per_day(cfg)
    sust_max_gap = policy.sust_adjunct_max_gap if policy is not None else 2
    by_teacher_day: dict[tuple[str, str], set[int]] = defaultdict(set)
    teacher_day_row_count: dict[tuple[str, str], int] = defaultdict(int)
    scheduled_teachers_set: set[str] = set()
    teacher_active_day_counts: dict[str, int] = defaultdict(int)
    for r in all_rows:
        if r.get("period") is None:
            continue
        for t in (r.get("teachers") or ([r["teacher_code"]] if r.get("teacher_code") else [])):
            tu = str(t).strip().upper()
            if not tu:
                continue
            scheduled_teachers_set.add(tu)
            by_teacher_day[(tu, str(r["day"]))].add(int(r["period"]))
            teacher_day_row_count[(tu, str(r["day"]))] += 1

    max_faculty_daily_observed = 0
    teachers_at_cap: set[str] = set()
    faculty_days_at_worst_case = 0
    for (tu, dname), cnt in sorted(teacher_day_row_count.items()):
        if cnt > 0:
            teacher_active_day_counts[tu] += 1
        if cnt > max_faculty_daily_observed:
            max_faculty_daily_observed = cnt
        if target_faculty_daily is not None and cnt > target_faculty_daily:
            if max_faculty_daily is None or cnt <= max_faculty_daily:
                faculty_days_at_worst_case += 1
        if max_faculty_daily is not None:
            if cnt == max_faculty_daily:
                teachers_at_cap.add(tu)
            elif cnt > max_faculty_daily:
                _record_violation(
                    "faculty_daily_cap_violations",
                    {
                        "teacher": tu,
                        "day": dname,
                        "classes": cnt,
                        "max_allowed": max_faculty_daily,
                    },
                )
    teachers_with_zero_class_days = sum(
        1 for tu in scheduled_teachers_set if teacher_active_day_counts.get(tu, 0) < len(days)
    )

    day_idx_map = {d: i for i, d in enumerate(days)}
    sust_split_days = 0
    sust_checked = 0
    for tu, prof in teacher_profiles.items():
        if not prof.get("is_sust_adjunct"):
            continue
        sust_checked += 1
        for dname, di in day_idx_map.items():
            used = by_teacher_day.get((tu, dname), set())
            if len(used) < 2:
                continue
            seq = topology.day_grid_pidx.get(di, [])
            positions = [seq.index(p) for p in used if p in seq]
            if len(positions) >= 2:
                lo, hi = min(positions), max(positions)
                run = 0
                max_run = 0
                for pos in range(lo, hi + 1):
                    if seq[pos] not in used:
                        run += 1
                        max_run = max(max_run, run)
                    else:
                        run = 0
                if max_run > sust_max_gap:
                    _record_violation(
                        "r9_sust_gap_violations",
                        {"teacher": tu, "day": dname, "max_internal_gap": max_run, "allowed": sust_max_gap},
                    )
            pre = set(topology.pre_break_pidx.get(di, []))
            post = set(topology.post_break_pidx.get(di, []))
            if (used & pre) and (used & post):
                sust_split_days += 1

    # ── R8 Faculty preference & avoided-slot soft metric ───────────────────
    pref_matched = 0
    pref_total = 0
    avoided_hits = 0
    avoided_total = 0
    for r in all_rows:
        if r.get("period") is None:
            continue
        dname = str(r["day"])
        pidx_val = int(r["period"])
        pm = pmeta.get(pidx_val)
        for t in (r.get("teachers") or ([r["teacher_code"]] if r.get("teacher_code") else [])):
            prof = teacher_profiles.get(str(t).strip().upper()) or {}
            prefs = prof.get("preferred_slots") or ()
            if prefs:
                pref_total += 1
                if any(slot_within_window(w, dname, pidx_val, pm) for w in prefs):
                    pref_matched += 1
            avoided = prof.get("avoided_slots") or ()
            if avoided:
                avoided_total += 1
                if any(slot_within_window(w, dname, pidx_val, pm) for w in avoided):
                    avoided_hits += 1

    # ── R6 Adjunct distinct-course soft metric ─────────────────────────────
    adjunct_metrics: list[dict[str, Any]] = []
    bands = policy.adjunct_day_bands if policy is not None else domain.AdjunctDayBandPolicy()
    strict_adjunct = bool(cfg.get("strict_adjunct_day_bands", False))
    for tu, prof in sorted(teacher_profiles.items()):
        if str(prof.get("employment_type") or "").lower() != "adjunct":
            continue
        courses_taught = sorted({
            str(r["subject_code"]).strip().upper()
            for r in all_rows
            if tu in [str(x).strip().upper() for x in (r.get("teachers") or ([r["teacher_code"]] if r.get("teacher_code") else []))]
        })
        if not courses_taught:
            continue
        active_days_set = sorted({
            str(r["day"])
            for r in all_rows
            if tu in [str(x).strip().upper() for x in (r.get("teachers") or ([r["teacher_code"]] if r.get("teacher_code") else []))]
        })
        c = len(courses_taught)
        band = (
            (1, bands.two_courses_max_days) if c == 2
            else (bands.three_courses_min_days, bands.three_courses_max_days) if c == 3
            else (bands.four_plus_courses_min_days, bands.four_plus_courses_max_days) if c >= 4
            else None
        )
        in_band = True if band is None else (band[0] <= len(active_days_set) <= band[1])
        if strict_adjunct and not in_band:
            _record_violation(
                "r6_adjunct_band_violations",
                {"teacher": tu, "distinct_courses": courses_taught, "active_days": len(active_days_set), "target_band": list(band) if band else None},
            )
        adjunct_metrics.append(
            {
                "teacher": tu,
                "distinct_courses": courses_taught,
                "distinct_course_count": c,
                "active_days": len(active_days_set),
                "target_band": list(band) if band else None,
                "in_band": in_band,
            }
        )

    # ── Universal Section Gap & Daily Load Bounds Check (<= 2 empty slots; 2–5 normal, 6 worst-case)
    r12_paired = 0
    r12_total = 0
    r3_single_holes = 0
    section_max_gap_observed = 0
    max_sec_gap_allowed = effective_max_section_internal_gap(cfg)
    sec_target_min, sec_target_max, sec_hard_max = effective_section_daily_bounds(cfg)
    sec_min_active_observed: int | None = None
    sec_max_daily_observed = 0
    sec_days_below_min = 0
    sec_days_at_worst_case_six = 0
    sec_days_span_over_target = 0
    sec_days_edge_anchored = 0
    sec_active_daytime_days = 0
    sec_worst_case_examples: list[str] = []
    sec_under_min_examples: list[str] = []

    all_sec_day_periods: dict[tuple[str, str], dict[str, list[int]]] = defaultdict(lambda: defaultdict(list))
    for r in all_rows:
        if r.get("is_service") or r.get("period") is None:
            continue
        for grp in atomic_groups(r["batch"], r["section"]):
            all_sec_day_periods[grp][str(r["day"])].append(int(r["period"]))

    # Determine per-section reachability of hard min >= sec_target_min (matching solver logic)
    same_day_ok_val = bool(cfg.get("allow_same_day_sessions", False))
    same_day_exempt_val = cfg.get("same_day_exempt_courses") or set()
    sec_offerings_val: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
    for o in offerings:
        if o.get("is_service") or int(o.get("required_sessions") or 0) <= 0:
            continue
        for grp in atomic_groups(o["batch"], o["section"]):
            sec_offerings_val[grp].append(o)

    def _is_sec_min_daily_reachable_val(sec_key: tuple[str, str]) -> bool:
        if sec_target_min <= 1:
            return False
        sec_offs = sec_offerings_val.get(sec_key) or []
        total_cnt = sum(int(o.get("required_sessions") or 0) for o in sec_offs)
        min_days_req = 1
        needed_by_oid: dict[int, int] = {}
        mode_by_oid: dict[int, str] = {}
        for o in sec_offs:
            oid = o["oid"]
            cnt = int(o.get("required_sessions") or 0)
            cr = o.get("credit")
            is_lab = bool(o.get("is_lab"))
            code_u = str(o.get("code") or "").strip().upper()
            is_r13_cand = is_r13_consecutive_theory_offering(o, cfg)
            is_r12_two = (
                policy is not None
                and is_lab
                and cr is not None
                and abs(float(cr) - 2.0) < 1e-6
            )
            if is_r13_cand:
                nd, md = 1, "r13"
            elif is_r12_two:
                nd, md = max(1, cnt - 1), "r12"
            elif same_day_ok_val or code_u in same_day_exempt_val:
                nd, md = 1, "exempt"
            else:
                nd, md = cnt, "single"
            needed_by_oid[oid] = nd
            mode_by_oid[oid] = md
            if nd > min_days_req:
                min_days_req = nd

        if total_cnt < sec_target_min * min_days_req:
            return False

        off_days_cfg = cfg.get("off_days") or {}
        blocked_cfg = cfg.get("blocked_periods") or {}
        day_cap: dict[int, int] = {}
        oid_days: dict[int, set[int]] = defaultdict(set)
        oid_slots: dict[int, set[tuple[int, int]]] = defaultdict(set)
        for di, dname in enumerate(days):
            seq_di = topology.day_grid_pidx.get(di, [])
            day_blk = blocked_cfg.get(dname, set())
            cap_di = 0
            for o in sec_offs:
                oid = o["oid"]
                teachers = o.get("teachers") or ([o["teacher"]] if o.get("teacher") else [])
                if any(dname in (off_days_cfg.get(str(t).strip().upper()) or set()) for t in teachers):
                    continue
                fake_session = {
                    "batch": o.get("batch"),
                    "section": o.get("section"),
                    "code": o.get("code"),
                    "is_lab": o.get("is_lab"),
                    "is_service": o.get("is_service"),
                    "teachers": teachers,
                    "teacher": teachers[0] if teachers else None,
                }
                open_periods = {
                    p
                    for p in {*seq_di, *topology.online_pidx}
                    if p not in day_blk
                    and not (o.get("is_lab") and p in topology.online_pidx)
                    and session_slot_allowed_by_teachers_and_rooms(
                        fake_session, o, dname, p, pmeta, cfg, physics_codes
                    )
                }
                oid_slots[oid].update((di, p) for p in open_periods)
                if open_periods.isdisjoint(seq_di):
                    continue
                oid_days[oid].add(di)
                md = mode_by_oid[oid]
                cnt = int(o.get("required_sessions") or 0)
                if md == "r13":
                    cap_di += 2 if cnt >= 2 else 0
                elif md == "r12":
                    cap_di += min(2, cnt)
                elif md == "exempt":
                    cap_di += cnt
                else:
                    cap_di += 1
            teachable_cnt = len(topology.day_teachable_pidx.get(di, seq_di))
            day_cap[di] = min(cap_di, teachable_cnt)

        for oid, nd in needed_by_oid.items():
            pairable = [di for di in oid_days.get(oid, set()) if day_cap.get(di, 0) >= sec_target_min]
            if len(pairable) < nd:
                return False
        return section_daily_minimum_is_attainable(
            [
                {
                    "oid": o["oid"],
                    "cohort": o.get("cohort"),
                    "code": str(o.get("code") or ""),
                    "count": int(o.get("required_sessions") or 0),
                    "mode": mode_by_oid[o["oid"]],
                    "slots": oid_slots[o["oid"]],
                }
                for o in sec_offs
            ],
            topology=topology,
            cfg=cfg,
        )

    _sec_min_reach_cache: dict[tuple[str, str], bool] = {}

    for sec, day_map in sorted(all_sec_day_periods.items()):
        sec_label = f"{sec[0]}-{sec[1]}" if sec[1] else sec[0]
        for dname, plist in sorted(day_map.items()):
            di = day_idx_map.get(dname)
            seq = topology.day_grid_pidx.get(di, []) if di is not None else []
            seq_set = set(seq)
            daytime_plist = [p for p in plist if p in seq_set] if seq_set else list(plist)
            day_cnt = len(plist)
            daytime_cnt = len(daytime_plist)
            if day_cnt > 0:
                if day_cnt > sec_max_daily_observed:
                    sec_max_daily_observed = day_cnt
                if sec_hard_max is not None and day_cnt > sec_hard_max:
                    _record_violation(
                        "section_daily_cap_violations",
                        {
                            "section": sec_label,
                            "day": dname,
                            "classes": day_cnt,
                            "max_allowed": sec_hard_max,
                        },
                    )
            if daytime_cnt > 0:
                sec_active_daytime_days += 1
                if sec_min_active_observed is None or daytime_cnt < sec_min_active_observed:
                    sec_min_active_observed = daytime_cnt
                if sec_target_max is not None and daytime_cnt > sec_target_max:
                    sec_days_at_worst_case_six += 1
                    if len(sec_worst_case_examples) < 20:
                        sec_worst_case_examples.append(f"{sec_label} ({dname}: {daytime_cnt})")
                if sec_target_min > 1 and daytime_cnt < sec_target_min:
                    sec_days_below_min += 1
                    if len(sec_under_min_examples) < 20:
                        sec_under_min_examples.append(f"{sec_label} ({dname}: {daytime_cnt})")
                    if sec not in _sec_min_reach_cache:
                        _sec_min_reach_cache[sec] = _is_sec_min_daily_reachable_val(sec)
                    if _sec_min_reach_cache[sec]:
                        _record_violation(
                            "section_min_daily_violations",
                            {
                                "section": sec_label,
                                "day": dname,
                                "classes": daytime_cnt,
                                "min_required": sec_target_min,
                            },
                        )
            if di is None or not seq or not daytime_plist:
                continue
            used = set(daytime_plist)
            positions = [seq.index(p) for p in used if p in seq]
            if positions:
                lo, hi = min(positions), max(positions)
                span_slots = hi - lo + 1
                if lo == 0 or hi == len(seq) - 1:
                    sec_days_edge_anchored += 1
                if sec_hard_max is not None and len(seq) > sec_hard_max and span_slots > sec_hard_max:
                    _record_violation(
                        "section_daily_span_violations",
                        {
                            "section": sec_label,
                            "day": dname,
                            "span_slots": span_slots,
                            "max_allowed": sec_hard_max,
                        },
                    )
                elif sec_target_max is not None and len(seq) > sec_target_max and span_slots > sec_target_max:
                    sec_days_span_over_target += 1
            if len(positions) >= 2:
                lo, hi = min(positions), max(positions)
                run = 0
                for pos in range(lo, hi + 1):
                    if seq[pos] not in used:
                        run += 1
                    else:
                        if run > section_max_gap_observed:
                            section_max_gap_observed = run
                        if run == 1:
                            r3_single_holes += 1
                        if run > max_sec_gap_allowed:
                            _record_violation(
                                "r3_section_gap_violations",
                                {"section": sec_label, "day": dname, "gap_slots": run, "max_allowed": max_sec_gap_allowed},
                            )
                        run = 0

    # ── Universal R13 consecutive-pair validation (global toggle OR per-course override) ─
    rows_by_cc_all: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
    for r in all_rows:
        cohort = f"{r['batch']}-{r['section']}" if r.get("section") else str(r["batch"])
        rows_by_cc_all[(cohort, r["subject_code"])].append(r)

    for o in offerings:
        if not is_r13_consecutive_theory_offering(o, cfg):
            continue
        cc_rows = rows_by_cc_all.get((o["cohort"], o["code"]), [])
        code = str(o["code"]).strip().upper()
        if len(cc_rows) != 2:
            _record_violation(
                "r13_low_credit_theory_violations",
                {"cohort": o["cohort"], "code": code, "reason": f"Expected 2 classes, got {len(cc_rows)}"},
            )
        else:
            r0, r1 = sorted(cc_rows, key=lambda item: int(item.get("period") or 0))
            di = day_idx_map.get(str(r0["day"]))
            pair = (int(r0["period"]), int(r1["period"])) if r0.get("period") and r1.get("period") else None
            valid_nb = set(topology.non_break_adj_pairs.get(di, [])) if di is not None else set()
            if r0["day"] != r1["day"] or pair not in valid_nb or room_key(r0["room"], aliases) != room_key(r1["room"], aliases):
                _record_violation(
                    "r13_low_credit_theory_violations",
                    {
                        "cohort": o["cohort"],
                        "code": code,
                        "days": [r0["day"], r1["day"]],
                        "periods": [r0.get("period"), r1.get("period")],
                        "rooms": [r0["room"], r1["room"]],
                    },
                )

    # ── Committee Policy Mode hard checks (R1, R2, R12) ────────────────────
    if policy is not None:
        # Build atomic section day->periods & active days
        sec_day_periods: dict[tuple[str, str], dict[str, list[int]]] = defaultdict(lambda: defaultdict(list))
        for r in all_rows:
            if r.get("is_service") or r.get("period") is None:
                continue
            for grp in atomic_groups(r["batch"], r["section"]):
                if grp[1]:
                    sec_day_periods[grp][str(r["day"])].append(int(r["period"]))

        # Include non-service offerings even if 0 rows (recomputed independently)
        all_non_service_secs: set[tuple[str, str]] = set(sec_day_periods.keys())
        for o in offerings:
            if not o.get("is_service"):
                for grp in atomic_groups(o["batch"], o["section"]):
                    if grp[1]:
                        all_non_service_secs.add(grp)

        override_map = {
            (ov.batch.strip(), ov.section.strip().upper()): set(ov.weekend_days)
            for ov in policy.section_weekend_overrides
        }
        sec_off_counts: dict[tuple[str, str], int] = {}
        for sec in sorted(all_non_service_secs):
            day_map = sec_day_periods.get(sec, {})
            if len(days) == 7:
                free_days = [d for d in days if not day_map.get(d)]
                sec_off_counts[sec] = len(free_days)
                has_consec = any(
                    (days[k] in free_days and days[(k + 1) % 7] in free_days)
                    for k in range(7)
                )
                if not has_consec:
                    _record_violation(
                        "r1_section_weekend_violations",
                        {"section": f"{sec[0]}-{sec[1]}", "free_days": free_days},
                    )
                ov = override_map.get((sec[0], sec[1].upper()))
                if ov and not ov.issubset(set(free_days)):
                    _record_violation(
                        "r1_section_weekend_violations",
                        {"section": f"{sec[0]}-{sec[1]}", "expected_override": sorted(ov), "free_days": free_days},
                    )

        if len(days) == 7:
            batch_secs: dict[str, list[tuple[str, str]]] = defaultdict(list)
            for sec in all_non_service_secs:
                batch_secs[sec[0]].append(sec)
            for batch_id, secs in batch_secs.items():
                if len(secs) < 2:
                    continue
                counts = [sec_off_counts[s] for s in secs]
                spread = max(counts) - min(counts)
                if spread > policy.batch_max_off_day_spread:
                    _record_violation(
                        "r2_batch_fairness_violations",
                        {"batch": batch_id, "off_day_counts": {f"{s[0]}-{s[1]}": sec_off_counts[s] for s in secs}, "spread": spread, "max_allowed": policy.batch_max_off_day_spread},
                    )

        # R12 & R13 pattern checks per offering
        rows_by_cc: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
        for r in all_rows:
            cohort = f"{r['batch']}-{r['section']}" if r.get("section") else str(r["batch"])
            rows_by_cc[(cohort, r["subject_code"])].append(r)

        for o in offerings:
            cc_rows = rows_by_cc.get((o["cohort"], o["code"]), [])
            code = str(o["code"]).strip().upper()
            cr = o.get("credit")
            is_lab = bool(o.get("is_lab"))

            # R12 2-credit sessional consecutive same-lab & D5 break crossing
            if is_lab and cr is not None and abs(float(cr) - 2.0) < 1e-6:
                r12_total += 1
                by_d: dict[str, list[dict[str, Any]]] = defaultdict(list)
                for rr in cc_rows:
                    by_d[str(rr["day"])].append(rr)
                paired_here = False
                for dname, drs in by_d.items():
                    if len(drs) > 2:
                        _record_violation("r12_sessional_pattern_violations", {"cohort": o["cohort"], "code": code, "day": dname, "count": len(drs)})
                    elif len(drs) == 2:
                        drs_s = sorted(drs, key=lambda item: int(item.get("period") or 0))
                        di = day_idx_map.get(dname)
                        pair = (int(drs_s[0]["period"]), int(drs_s[1]["period"]))
                        nb = set(topology.non_break_adj_pairs.get(di, [])) if di is not None else set()
                        br = set(topology.break_adj_pairs.get(di, [])) if di is not None else set()
                        same_room = room_key(drs_s[0]["room"], aliases) == room_key(drs_s[1]["room"], aliases)
                        if pair in br and not policy.allow_sessional_across_break:
                            _record_violation(
                                "r12_sessional_pattern_violations",
                                {"cohort": o["cohort"], "code": code, "day": dname, "periods": list(pair), "reason": "Break-crossing sessional pair disabled (CRS-01)"},
                            )
                        elif not same_room or (pair not in nb and pair not in br):
                            _record_violation(
                                "r12_sessional_pattern_violations",
                                {"cohort": o["cohort"], "code": code, "day": dname, "periods": list(pair), "rooms": [drs_s[0]["room"], drs_s[1]["room"]]},
                            )
                        else:
                            paired_here = True
                if paired_here:
                    r12_paired += 1

    # ── Hybrid R7/R6/R5 Resolved Faculty Off-Days & R7 Hard Compliance ───────
    teacher_active_days: dict[str, set[str]] = defaultdict(set)
    assigned_acronyms: set[str] = set()
    for r in all_rows:
        r_teachers = r.get("teachers") or ([r["teacher_code"]] if r.get("teacher_code") else [])
        for t in r_teachers:
            tu = str(t).strip().upper()
            if tu:
                assigned_acronyms.add(tu)
                if r.get("day"):
                    teacher_active_days[tu].add(str(r["day"]))
    for o in offerings:
        if o.get("pending_faculty_source_rows"):
            continue
        for t in (o.get("teachers") or ()):
            tu = str(t).strip().upper()
            if tu:
                assigned_acronyms.add(tu)

    resolved_faculty_off_days: list[dict[str, Any]] = []
    for tu in sorted(assigned_acronyms):
        prof = teacher_profiles.get(tu) or {}
        emp = str(prof.get("employment_type") or "permanent").strip().lower()
        declared = [d for d in (prof.get("off_days") or ()) if d in days]
        active = [d for d in days if d in teacher_active_days.get(tu, set())]
        free = [d for d in days if d not in teacher_active_days.get(tu, set())]

        if emp == "permanent":
            if resolved_off_days_by_teacher and tu in resolved_off_days_by_teacher:
                resolved = [d for d in resolved_off_days_by_teacher[tu] if d in days]
            elif len(declared) >= 2:
                resolved = list(declared)
            else:
                extra_needed = max(0, 2 - len(declared))
                extra_free = [d for d in free if d not in declared][:extra_needed]
                resolved = list(declared) + extra_free
            provenance = (
                "declared"
                if len(declared) >= 2
                else ("partial_hybrid" if len(declared) == 1 else "solver_resolved")
            )
            if (prof.get("explicit_employment_type", False) or policy is not None) and len(days) >= 2:
                required_min = 3 if (len(declared) == 3 and prof.get("allow_three_off_days")) else 2
                if not set(declared).issubset(set(free)) or len(free) < required_min:
                    _record_violation(
                        "r7_permanent_offday_violations",
                        {
                            "teacher": tu,
                            "declared_off_days": declared,
                            "free_days": free,
                            "required_min": required_min,
                        },
                    )
        elif emp in ("adjunct", "contractual"):
            resolved = list(free)
            if declared and set(free) == set(declared):
                provenance = "declared"
            elif declared:
                provenance = "partial_hybrid"
            else:
                provenance = "solver_resolved"
        else:  # guest
            avail_slots = prof.get("available_slots") or ()
            if avail_slots:
                avail_days = {
                    str(w.get("day") if isinstance(w, dict) else getattr(w, "day", "")).strip()
                    for w in avail_slots
                }
                resolved = [d for d in days if d not in avail_days or d in declared]
                provenance = "declared"
            else:
                resolved = list(free)
                provenance = "declared" if declared else "solver_resolved"

        resolved_faculty_off_days.append(
            {
                "acronym": tu,
                "employment_type": emp,
                "declared_off_days": declared,
                "resolved_off_days": resolved,
                "active_teaching_days": active,
                "provenance": provenance,
            }
        )

    # ── Tri-Semester Room Pool Enforcement Check ─────────────────────────────
    tri_pools_val = tri_semester_room_pools(cfg)
    tri_th_keys = {room_key(rn, aliases) for rn in tri_pools_val["theory"]}
    tri_cse_keys = {room_key(rn, aliases) for rn in tri_pools_val["cse_lab"]}
    if tri_th_keys or tri_cse_keys:
        off_by_cc = {(o["cohort"], o["code"]): o for o in offerings}
        for r in all_rows:
            if r.get("is_service"):
                continue
            rm = str(r.get("room") or "")
            if not rm or rm in ("TBA", TEACHER_BUSY_ONLY_ROOM):
                continue
            if not is_trimester_section_cohort(r.get("batch"), r.get("section"), cfg):
                continue
            rk = room_key(rm, aliases)
            cohort = f"{r['batch']}-{r['section']}" if r.get("section") else str(r["batch"])
            off_obj = off_by_cc.get((cohort, r.get("subject_code"))) or {}
            override = parse_room_pool_override(off_obj.get("room_pool_override"))
            if r.get("is_lab"):
                lab_kind = classify_lab_kind(
                    str(r.get("subject_code") or ""),
                    off_obj.get("course_dept"),
                    physics_lab_course_codes=physics_codes,
                    is_physics_lab=bool(off_obj.get("is_physics_lab")),
                    room_pool_override=override,
                )
                if lab_kind == "cse" and tri_cse_keys and rk not in tri_cse_keys:
                    _record_violation(
                        "tri_semester_room_pool_violations",
                        {
                            "cohort": cohort,
                            "code": r.get("subject_code"),
                            "day": r.get("day"),
                            "period": r.get("period"),
                            "room": rm,
                            "allowed_rooms": tri_pools_val["cse_lab"],
                        },
                    )
            else:
                if override != "gallery" and tri_th_keys and rk not in tri_th_keys:
                    _record_violation(
                        "tri_semester_room_pool_violations",
                        {
                            "cohort": cohort,
                            "code": r.get("subject_code"),
                            "day": r.get("day"),
                            "period": r.get("period"),
                            "room": rm,
                            "allowed_rooms": tri_pools_val["theory"],
                        },
                    )

    # ── Friday load & CSE lab theory overflow soft metrics ───────────────────
    friday_count = sum(1 for r in all_rows if str(r.get("day") or "").strip().casefold() == "friday")
    total_classes_count = len(all_rows)
    pools_detailed = resolved_room_pools_detailed(cfg)
    cse_lab_keys = {room_key(rn, aliases) for rn in pools_detailed["cse_lab"]}
    overflow_rows = [
        r for r in all_rows
        if not r.get("is_lab")
        and r.get("room")
        and r["room"] not in ("TBA", TEACHER_BUSY_ONLY_ROOM)
        and room_key(r["room"], aliases) in cse_lab_keys
    ]

    # ── Online Last-Resort & Daytime Room Utilization Audit ──────────────────
    online_p_set = set(topology.online_pidx)
    online_rows_val = [
        r for r in all_rows
        if r.get("period") is not None and int(r["period"]) in online_p_set
    ]
    lb_online_val, daytime_cse_cap_val = compute_theoretical_min_online(
        dataset.get("sessions") or [],
        {o["oid"]: o for o in offerings},
        days,
        sorted(pmeta.keys()),
        pmeta,
        cfg,
        physics_codes,
        online_p_set,
    )
    cse_th_and_lab_keys = {
        room_key(rn, aliases)
        for rn in (pools_detailed["theory"] + (pools_detailed["cse_lab"] if effective_allow_theory_in_cse_labs(cfg) else []))
    }
    used_daytime_cse_slots = len({
        (r["day"], int(r["period"]), room_key(str(r["room"]), aliases))
        for r in all_rows
        if r.get("period") is not None
        and int(r["period"]) not in online_p_set
        and r.get("room")
        and r["room"] not in ("TBA", TEACHER_BUSY_ONLY_ROOM)
        and room_key(str(r["room"]), aliases) in cse_th_and_lab_keys
    })
    unused_daytime_cse_slots = max(0, daytime_cse_cap_val - used_daytime_cse_slots) if online_p_set else 0

    total_policy_violations = sum(violations.values())
    soft_metrics = {
        "online_last_resort": {
            "online_sessions": len(online_rows_val),
            "theoretical_min_online": lb_online_val,
            "excess_online_above_theoretical_min": max(0, len(online_rows_val) - lb_online_val),
            "unused_daytime_cse_room_slots": unused_daytime_cse_slots,
        },
        "r8_faculty_preferences": {
            "matched_slots": pref_matched,
            "total_with_preferences": pref_total,
            "satisfaction_pct": round((pref_matched / pref_total) * 100.0, 1) if pref_total else None,
            "avoided_hits": avoided_hits,
            "total_with_avoided": avoided_total,
        },
        "r9_sust_compactness": {
            "sust_faculty_count": sust_checked,
            "split_break_days": sust_split_days,
        },
        "r12_sessional_pairs": {
            "paired_two_credit_labs": r12_paired,
            "total_two_credit_labs": r12_total,
            "allow_sessional_across_break": policy.allow_sessional_across_break if policy else False,
        },
        "r6_adjunct_workload": adjunct_metrics,
        "r3_single_slot_holes": r3_single_holes,
        "section_max_internal_gap": {
            "max_observed": section_max_gap_observed,
            "cap": max_sec_gap_allowed,
        },
        "friday_classes": {
            "count": friday_count,
            "total_classes": total_classes_count,
            "pct": round((friday_count / total_classes_count) * 100.0, 1) if total_classes_count else 0.0,
        },
        "max_faculty_daily_classes": {
            "max_observed": max_faculty_daily_observed,
            "target_max": target_faculty_daily,
            "cap": max_faculty_daily,
            "days_at_worst_case": faculty_days_at_worst_case,
            "teachers_at_cap": sorted(teachers_at_cap),
            "teachers_with_zero_class_days": teachers_with_zero_class_days,
            "zero_class_days_allowed": True,
        },
        "section_daily_classes": {
            "min_active_observed": sec_min_active_observed or 0,
            "max_observed": sec_max_daily_observed,
            "target_min": sec_target_min,
            "target_max": sec_target_max,
            "hard_cap": sec_hard_max,
            "days_below_target_min": sec_days_below_min,
            "days_at_worst_case_six": sec_days_at_worst_case_six,
            "days_span_over_target": sec_days_span_over_target,
            "edge_anchored_days": sec_days_edge_anchored,
            "active_daytime_days": sec_active_daytime_days,
            "edge_anchored_pct": round((sec_days_edge_anchored / sec_active_daytime_days) * 100.0, 1)
            if sec_active_daytime_days
            else 100.0,
            "worst_case_sections": sec_worst_case_examples,
            "under_min_sections": sec_under_min_examples,
        },
        "cse_lab_theory_overflow": {
            "enabled": effective_allow_theory_in_cse_labs(cfg),
            "overflow_classes": len(overflow_rows),
            "rooms_used": sorted({str(r["room"]) for r in overflow_rows}),
        },
        "resolved_faculty_off_days": resolved_faculty_off_days,
    }

    return {
        "policy_violations": dict(violations),
        "policy_violation_count": total_policy_violations,
        "policy_details": dict(details),
        "soft_metrics": soft_metrics,
        "resolved_faculty_off_days": resolved_faculty_off_days,
    }
