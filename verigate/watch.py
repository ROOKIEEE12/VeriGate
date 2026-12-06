"""Live file-watcher loop for ``verigate watch``."""

from __future__ import annotations

import json
import time
from dataclasses import asdict
from pathlib import Path
from typing import Callable

from .badges import compute_badges
from .config import WORK_DIR_NAME, GateConfig
from .gates.base import is_excluded_part
from .gates.runner import GateRunner
from .project import PROFILES, Project, apply_preset
from .results import GateReport

_WATCH_EXTS = frozenset({
    ".py", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".go", ".rs", ".toml",
})
_IGNORED = frozenset({"node_modules", ".next", "out", "dist", "build", "target"})


def snapshot_mtimes(workspace: Path) -> dict[str, int]:
    """Return relative POSIX path -> mtime_ns for watched files."""
    root = workspace.resolve()
    out: dict[str, int] = {}
    for item in root.rglob("*"):
        if not item.is_file():
            continue
        if item.suffix.lower() not in _WATCH_EXTS and item.name != "package.json":
            continue
        rel = item.relative_to(root)
        if any(is_excluded_part(part) or part in _IGNORED for part in rel.parts):
            continue
        try:
            out[rel.as_posix()] = item.stat().st_mtime_ns
        except OSError:
            continue
    return out


def run_watch_cycle(
    workspace: Path,
    *,
    profile: str = "quick",
    preset: str | None = None,
    changed_only: bool = False,
    base_ref: str = "HEAD",
    sandbox: str | None = None,
) -> GateReport:
    """Run one verification pass and persist report + badges for the UI."""
    root = workspace.resolve()
    project = Project.detect(root)
    config = GateConfig()
    project.apply(config)
    if sandbox:
        config.sandbox = sandbox
    if preset:
        apply_preset(config, preset)
    if profile in PROFILES:
        config.disabled = tuple(dict.fromkeys([*config.disabled, *PROFILES[profile]]))
    runner = GateRunner(root, config, project=project)
    report = runner.run(changed_only=changed_only, base_ref=base_ref)
    report.write_json(root / WORK_DIR_NAME / "reports" / f"{report.run_id}.json")
    badges = compute_badges(report, root)
    (root / WORK_DIR_NAME / "badges.json").write_text(
        json.dumps([asdict(b) for b in badges], indent=2), encoding="utf-8",
    )
    return report


def watch_workspace(
    workspace: Path,
    *,
    profile: str = "quick",
    preset: str | None = None,
    changed_only: bool = False,
    base_ref: str = "HEAD",
    sandbox: str | None = None,
    interval_s: float = 1.5,
    max_cycles: int | None = None,
    on_report: Callable[[GateReport], None] | None = None,
) -> int:
    """Poll for file edits and re-run deterministic gates on change."""
    root = workspace.resolve()
    last_snap = snapshot_mtimes(root)
    cycles = 0

    def emit(report: GateReport) -> None:
        if on_report is not None:
            on_report(report)
        else:
            ts = time.strftime("%H:%M:%S")
            print(f"[{ts}] {report.verdict()} ({report.duration_s:.1f}s) — {len(report.sources)} file(s)")

    emit(run_watch_cycle(root, profile=profile, preset=preset,
                         changed_only=changed_only, base_ref=base_ref,
                         sandbox=sandbox))
    cycles += 1
    if max_cycles is not None and cycles >= max_cycles:
        return 0

    try:
        while True:
            time.sleep(interval_s)
            current = snapshot_mtimes(root)
            if current != last_snap:
                last_snap = current
                emit(run_watch_cycle(root, profile=profile, preset=preset,
                                     changed_only=changed_only, base_ref=base_ref))
                cycles += 1
                if max_cycles is not None and cycles >= max_cycles:
                    return 0
    except KeyboardInterrupt:
        return 0
