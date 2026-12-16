"""Regenerate the web mirror and parity fixture from `engine/rule_registry.py`.

    python engine/tools/sync_rule_registry.py           # write both files
    python engine/tools/sync_rule_registry.py --check   # exit 1 when stale
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

ENGINE_DIR = Path(__file__).resolve().parents[1]
REPO_ROOT = ENGINE_DIR.parent
if str(ENGINE_DIR) not in sys.path:
    sys.path.insert(0, str(ENGINE_DIR))

import rule_registry  # noqa: E402

FIXTURE_PATH = REPO_ROOT / "test" / "fixtures" / "scheduling_rule_registry_v1.json"
TS_PATH = REPO_ROOT / "apps" / "web" / "src" / "core" / "rules" / "ruleRegistry.generated.ts"


def _json(value: object) -> str:
    return json.dumps(value, indent=2, ensure_ascii=False)


def render_fixture() -> str:
    return _json(rule_registry.export_registry_snapshot()) + "\n"


def render_typescript() -> str:
    return (
        "// Generated from engine/rule_registry.py. Do not edit by hand.\n"
        "// Regenerate with: python engine/tools/sync_rule_registry.py\n"
        "export const RULE_REGISTRY_SNAPSHOT = "
        + _json(rule_registry.export_registry_snapshot())
        + " as const;\n"
    )


def targets() -> dict[Path, str]:
    return {FIXTURE_PATH: render_fixture(), TS_PATH: render_typescript()}


def stale_targets() -> list[Path]:
    return [
        path for path, text in targets().items()
        if not path.exists() or path.read_text(encoding="utf-8") != text
    ]


def main(argv: list[str]) -> int:
    stale = stale_targets()
    if "--check" in argv:
        for path in stale:
            print(f"stale: {path.relative_to(REPO_ROOT)}")
        return 1 if stale else 0
    for path in stale:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(targets()[path], encoding="utf-8", newline="\n")
        print(f"wrote {path.relative_to(REPO_ROOT)}")
    if not stale:
        print("Rule registry mirrors are up to date.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
