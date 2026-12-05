"""Git-aware diff discovery for ``verigate verify --changed``."""

from __future__ import annotations

import re
import subprocess
from dataclasses import dataclass, field
from pathlib import Path

_SAFE_REF = re.compile(r"^[A-Za-z0-9_./~^@{}:\-]+$")
_HUNK = re.compile(r"^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@")


def validate_git_ref(ref: str) -> str:
    """Validate a git ref/revision safely against option injection."""
    cleaned = ref.strip()
    if not cleaned or cleaned.startswith("-") or not _SAFE_REF.fullmatch(cleaned):
        raise ValueError(f"invalid git ref: {ref!r}")
    return cleaned


@dataclass
class GitDiff:
    changed_files: set[str] = field(default_factory=set)
    added_lines: dict[str, set[int]] = field(default_factory=dict)
    base_ref: str = "HEAD"
    error: str | None = None


def collect_git_diff(workspace: Path, base_ref: str = "HEAD") -> GitDiff:
    """Return workspace-relative POSIX paths and modified line sets."""
    try:
        ref = validate_git_ref(base_ref)
    except ValueError as exc:
        return GitDiff(base_ref=base_ref, error=str(exc))

    root = workspace.resolve()
    probe = _git(root, "rev-parse", "--show-toplevel")
    if probe.returncode != 0:
        return GitDiff(base_ref=ref, error="not a git repository")
    git_root = Path(probe.stdout.strip()).resolve()

    changed: set[str] = set()
    added: dict[str, set[int]] = {}

    # Tracked modifications against base_ref (fall back to working tree if HEAD missing).
    diff_names = _git(root, "diff", "--name-only", "--diff-filter=ACMRT", ref, "--", ".")
    if diff_names.returncode != 0 and ref == "HEAD":
        diff_names = _git(root, "diff", "--name-only", "--diff-filter=ACMRT", "--", ".")
    if diff_names.returncode != 0:
        return GitDiff(base_ref=ref, error=(diff_names.stderr or "git diff failed").strip())

    for line in diff_names.stdout.splitlines():
        rel = _workspace_rel(git_root, root, line.strip())
        if rel:
            changed.add(rel)

    # Untracked non-ignored files are also newly changed files.
    untracked = _git(root, "ls-files", "--others", "--exclude-standard", "--", ".")
    if untracked.returncode == 0:
        for line in untracked.stdout.splitlines():
            rel = _workspace_rel(git_root, root, line.strip())
            if rel:
                changed.add(rel)

    patch = _git(root, "diff", "-U0", "--no-color", ref, "--", ".")
    if patch.returncode == 0:
        _parse_hunks(git_root, root, patch.stdout, added)

    return GitDiff(changed_files=changed, added_lines=added, base_ref=ref)


def _git(cwd: Path, *args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["git", *args],
        cwd=cwd,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=30,
    )


def _workspace_rel(git_root: Path, workspace: Path, raw: str) -> str | None:
    if not raw:
        return None
    norm = raw.replace("\\", "/")
    candidate = (git_root / norm).resolve()
    try:
        return candidate.relative_to(workspace).as_posix()
    except ValueError:
        return None


def _parse_hunks(git_root: Path, workspace: Path, text: str,
                 out: dict[str, set[int]]) -> None:
    current: str | None = None
    for line in text.splitlines():
        if line.startswith("+++ b/"):
            current = _workspace_rel(git_root, workspace, line[6:].strip())
        elif line.startswith("@@ ") and current is not None:
            match = _HUNK.match(line)
            if not match:
                continue
            start = int(match.group(1))
            count = int(match.group(2) or "1")
            if count > 0:
                out.setdefault(current, set()).update(range(start, start + count))
