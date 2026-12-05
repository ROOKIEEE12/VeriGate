"""Shared test setup.

Tests must never read or write the developer's own ~/.verigate/projects.json,
so VERIGATE_HOME points every test at a throwaway directory. The gate tool
venv (VERIGATE_VENV) is deliberately left alone: rebuilding it per test
would cost minutes.
"""

from __future__ import annotations

import pytest


@pytest.fixture(autouse=True)
def _isolated_verigate_home(tmp_path_factory, monkeypatch):
    monkeypatch.setenv("VERIGATE_HOME", str(tmp_path_factory.mktemp("verigate-home")))
