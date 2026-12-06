"""Tests for multi-language verification, git diff mode, watch mode, presets,
run comparison, and PR comment CI export."""

from __future__ import annotations

import json
import shutil
import subprocess
import threading
from pathlib import Path

import pytest

from verigate.badges import PARTIAL, compute_badges
from verigate.ci_export import render_workflow
from verigate.config import GateConfig
from verigate.gates import GateRunner
from verigate.git_diff import validate_git_ref
from verigate.project import Project, apply_preset
from verigate.results import Finding, GateReport, GateResult, Severity, Status
from verigate.server import JobManager, create_server
from verigate.server.projects import ProjectRegistry
from verigate.watch import run_watch_cycle, snapshot_mtimes

NODE = shutil.which("node")


@pytest.mark.skipif(NODE is None, reason="node is not installed")
def test_js_project_full_verification_passes(tmp_path: Path):
    ws = tmp_path / "jsgood"
    ws.mkdir()
    (ws / "package.json").write_text(json.dumps({"name": "jsgood", "version": "1.0.0"}), encoding="utf-8")
    (ws / "calc.mjs").write_text(
        "export function clamp(v, lo, hi) {\n"
        "  if (v < lo) return lo;\n"
        "  if (v > hi) return hi;\n"
        "  return v;\n"
        "}\n",
        encoding="utf-8",
    )
    (ws / "calc.test.mjs").write_text(
        "import test from 'node:test';\n"
        "import assert from 'node:assert/strict';\n"
        "import { clamp } from './calc.mjs';\n"
        "test('clamp bounds', () => {\n"
        "  assert.equal(clamp(-5, 0, 10), 0);\n"
        "  assert.equal(clamp(0, 0, 10), 0);\n"
        "  assert.equal(clamp(5, 0, 10), 5);\n"
        "  assert.equal(clamp(10, 0, 10), 10);\n"
        "  assert.equal(clamp(20, 0, 10), 10);\n"
        "});\n",
        encoding="utf-8",
    )

    project = Project.detect(ws)
    assert "javascript" in project.languages

    report = GateRunner(ws, GateConfig(), project=project).run()
    by_id = {r.gate_id: r for r in report.results}
    assert by_id["G1"].status is Status.PASS
    assert by_id["G8"].status is Status.PASS
    assert by_id["G2"].status is Status.PASS
    assert by_id["G5"].status is Status.PASS
    assert by_id["G4"].status is Status.PASS
    assert report.verdict() in ("VERIFIED", "PARTIALLY VERIFIED")


@pytest.mark.skipif(NODE is None, reason="node is not installed")
def test_js_vibe_project_catches_security_and_undeclared_dep(tmp_path: Path):
    ws = tmp_path / "jsbad"
    ws.mkdir()
    (ws / "package.json").write_text(json.dumps({"name": "jsbad", "version": "1.0.0"}), encoding="utf-8")
    (ws / "app.mjs").write_text(
        "import fakePkg from 'hallucinated-pkg-xyz';\n"
        "export function run(x) {\n"
        "  return eval(x) + String(fakePkg);\n"
        "}\n",
        encoding="utf-8",
    )
    (ws / "app.test.mjs").write_text(
        "import test from 'node:test';\n"
        "test('dummy', () => {});\n",
        encoding="utf-8",
    )

    report = GateRunner(ws, GateConfig(disabled=("G4",))).run()
    by_id = {r.gate_id: r for r in report.results}
    assert by_id["G8"].status is Status.FAIL
    assert any(f.code == "undeclared-npm-dep" for f in by_id["G8"].findings)
    assert by_id["G5"].status is Status.FAIL
    assert any(f.code == "js-eval" for f in by_id["G5"].findings)
    assert report.verdict() == "UNVERIFIED"


def test_go_missing_toolchain_never_reports_verified(tmp_path: Path, monkeypatch):
    ws = tmp_path / "goproj"
    ws.mkdir()
    (ws / "go.mod").write_text("module example.com/demo\n\ngo 1.22\n", encoding="utf-8")
    (ws / "main.go").write_text("package main\nfunc Add(a, b int) int { return a + b }\n", encoding="utf-8")
    (ws / "main_test.go").write_text("package main\nimport \"testing\"\nfunc TestAdd(t *testing.T) {}\n", encoding="utf-8")

    monkeypatch.setattr("shutil.which", lambda name: None)
    project = Project.detect(ws)
    assert project.languages == ["go"]
    report = GateRunner(ws, GateConfig(), project=project).run(only=["G1", "G2"])
    assert report.verdict() != "VERIFIED"
    assert all(r.status is Status.SKIP for r in report.results)


def test_git_diff_mode_scopes_files_and_marks_partial(tmp_path: Path):
    ws = tmp_path / "repo"
    ws.mkdir()
    subprocess.run(["git", "init", "-q", "-b", "main"], cwd=ws, check=True)
    subprocess.run(["git", "config", "user.name", "Tester"], cwd=ws, check=True)
    subprocess.run(["git", "config", "user.email", "t@example.com"], cwd=ws, check=True)

    (ws / "a.py").write_text("def fa(x: int) -> int:\n    return x + 1\n", encoding="utf-8")
    (ws / "b.py").write_text("def fb(x: int) -> int:\n    return x * 2\n", encoding="utf-8")
    (ws / "tests").mkdir()
    (ws / "tests" / "test_all.py").write_text(
        "from a import fa\nfrom b import fb\ndef test_both():\n    assert fa(1) == 2 and fb(2) == 4\n",
        encoding="utf-8",
    )
    subprocess.run(["git", "add", "-A"], cwd=ws, check=True)
    subprocess.run(["git", "commit", "-q", "-m", "init"], cwd=ws, check=True)

    # Modify only b.py
    (ws / "b.py").write_text("def fb(x: int) -> int:\n    return x * 3\n", encoding="utf-8")
    (ws / "tests" / "test_all.py").write_text(
        "from a import fa\nfrom b import fb\ndef test_both():\n    assert fa(1) == 2 and fb(2) == 6\n",
        encoding="utf-8",
    )

    report = GateRunner(ws, GateConfig(sandbox="local")).run(
        only=["G1", "G2"], changed_only=True, base_ref="HEAD",
    )
    assert report.diff_scoped is True
    assert report.sources == ["b.py"]
    assert report.verdict() == "PARTIALLY VERIFIED"
    badges = compute_badges(report, ws)
    assert badges[0].path == "b.py" and badges[0].badge == PARTIAL


def test_git_ref_rejects_option_injection():
    with pytest.raises(ValueError):
        validate_git_ref("--upload-pack=evil")
    with pytest.raises(ValueError):
        validate_git_ref("main;rm -rf /")
    assert validate_git_ref("HEAD~1") == "HEAD~1"


def test_presets_and_pr_comment_workflow(tmp_path: Path):
    (tmp_path / "pyproject.toml").write_text(
        '[project]\nname = "p"\n[tool.verigate]\npreset = "ai-audit"\n',
        encoding="utf-8",
    )
    (tmp_path / "app.py").write_text("x = 1\n", encoding="utf-8")
    project = Project.detect(tmp_path)
    cfg = project.apply(GateConfig())
    assert cfg.thresholds.min_branch_coverage == 80.0
    assert cfg.thresholds.min_mutation_score == 70.0
    assert cfg.thresholds.max_mutants == 60

    apply_preset(cfg, "library")
    assert cfg.thresholds.min_branch_coverage == 85.0

    wf = render_workflow(pr_comment=True)
    assert "pull-requests: write" in wf
    assert "actions/github-script@v7" in wf
    assert "verigate-pr-report" in wf


def test_watch_cycle_and_mtime_snapshot(tmp_path: Path):
    ws = tmp_path / "w"
    ws.mkdir()
    (ws / "app.py").write_text("def ok() -> int:\n    return 1\n", encoding="utf-8")
    (ws / "test_app.py").write_text("from app import ok\ndef test_ok():\n    assert ok() == 1\n", encoding="utf-8")
    snap1 = snapshot_mtimes(ws)
    assert "app.py" in snap1
    report = run_watch_cycle(ws, profile="quick", sandbox="local")
    assert report.verdict() == "PARTIALLY VERIFIED"
    assert (ws / ".verigate" / "badges.json").is_file()


def test_compare_runs_endpoint(tmp_path: Path):
    proj = tmp_path / "app"
    proj.mkdir()
    (proj / "app.py").write_text("x = 1\n", encoding="utf-8")
    r1 = GateReport("run-1", str(proj), "local-venv", [
        GateResult("G2", "Test execution", Status.PASS, "2 passed", score=2.0),
        GateResult("G3", "Branch coverage", Status.FAIL, "60%", score=60.0,
                   findings=[Finding(Severity.MEDIUM, "low-cov", "low cov", "app.py", 1)]),
    ], sources=["app.py"])
    r2 = GateReport("run-2", str(proj), "local-venv", [
        GateResult("G2", "Test execution", Status.PASS, "4 passed", score=4.0),
        GateResult("G3", "Branch coverage", Status.PASS, "90%", score=90.0),
        GateResult("G5", "Security scan", Status.FAIL, "1 issue",
                   findings=[Finding(Severity.HIGH, "B101", "assert used", "app.py", 1)]),
    ], sources=["app.py"])
    r1.write_json(proj / ".verigate" / "reports" / "run-1.json")
    r2.write_json(proj / ".verigate" / "reports" / "run-2.json")

    manager = JobManager([tmp_path / "ws"], registry=ProjectRegistry(tmp_path / "reg.json"))
    manager.add_project(str(proj))
    srv = create_server(port=0, manager=manager)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    import http.client
    from urllib.parse import quote
    try:
        conn = http.client.HTTPConnection("127.0.0.1", srv.server_address[1], timeout=10)
        conn.request(
            "GET",
            f"/api/project/compare?path={quote(str(proj))}&base=run-1&head=run-2",
            headers={"Host": f"127.0.0.1:{srv.server_address[1]}"},
        )
        resp = conn.getresponse()
        data = json.loads(resp.read())
        conn.close()
        assert resp.status == 200
        assert data["deltas"]["coverage"] == 30.0
        assert data["deltas"]["tests"] == 2.0
        assert len(data["fixed"]) == 1 and data["fixed"][0]["code"] == "low-cov"
        assert len(data["introduced"]) == 1 and data["introduced"][0]["code"] == "B101"
    finally:
        srv.shutdown()
        srv.server_close()
        manager.shutdown()
