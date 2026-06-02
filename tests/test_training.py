"""Tests for the local training/distillation subsystem.

All offline — the dry-run runner needs no ML stack, GPU, or network, so the
whole job pipeline (config -> subprocess -> result marker) is exercised here.
"""

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parent.parent
RUNNER = REPO / "services" / "training" / "runner.py"


# ── dataset helpers ────────────────────────────────────────────

def test_validate_jsonl_good_and_bad(tmp_path):
    from services.training import dataset as td

    good = tmp_path / "good.jsonl"
    good.write_text(
        json.dumps({"messages": [{"role": "user", "content": "hi"}]}) + "\n"
        + json.dumps({"prompt": "p", "completion": "c"}) + "\n",
        encoding="utf-8",
    )
    res = td.validate_jsonl(str(good))
    assert res["ok"] and res["rows"] == 2 and not res["errors"]

    bad = tmp_path / "bad.jsonl"
    bad.write_text('{"nope": 1}\nnot json at all{\n', encoding="utf-8")
    res2 = td.validate_jsonl(str(bad))
    # plain-text lines are tolerated as prompts, but {"nope":1} is rejected
    assert res2["errors"]


def test_save_dataset_roundtrip(tmp_path, monkeypatch):
    from services.training import dataset as td

    monkeypatch.setattr(td, "DATASETS_DIR", tmp_path)
    info = td.save_dataset("my set!", [{"prompt": "a"}, {"prompt": "b"}])
    assert info["rows"] == 2
    assert info["name"].endswith(".jsonl")
    saved = Path(info["path"])
    assert saved.exists() and saved.parent == tmp_path
    assert len(saved.read_text(encoding="utf-8").splitlines()) == 2


# ── jobs pure helpers ──────────────────────────────────────────

def test_pid_alive_none_and_self():
    from services.training import jobs

    assert jobs._pid_alive(None) is False
    assert jobs._pid_alive(os.getpid()) is True  # must not kill us


def test_parse_result(tmp_path):
    from services.training import jobs

    log = tmp_path / "train.log"
    log.write_text("noise\n:::RESULT:::" + json.dumps({"ok": True, "steps": 3}) + "\n", encoding="utf-8")
    out = jobs._parse_result(tmp_path)
    assert out == {"ok": True, "steps": 3}
    assert jobs._parse_result(tmp_path / "missing") is None


# ── runner dry-run (subprocess, offline) ───────────────────────

def _run_dry(cfg, tmp_path):
    cfg_path = tmp_path / "config.json"
    cfg.setdefault("workdir", str(tmp_path))
    cfg.setdefault("output_dir", str(tmp_path / "out"))
    cfg_path.write_text(json.dumps(cfg), encoding="utf-8")
    env = dict(os.environ, PYTHONUTF8="1")
    return subprocess.run(
        [sys.executable, str(RUNNER), str(cfg_path)],
        capture_output=True, text=True, env=env, timeout=60,
    )


def test_runner_dry_run_finetune(tmp_path):
    ds = tmp_path / "ds.jsonl"
    ds.write_text(json.dumps({"messages": [{"role": "user", "content": "q"},
                                           {"role": "assistant", "content": "a"}]}) + "\n",
                  encoding="utf-8")
    r = _run_dry({"mode": "finetune", "base_model": "some/model",
                  "dataset_path": str(ds), "dry_run": True}, tmp_path)
    assert r.returncode == 0, r.stdout + r.stderr
    assert ":::RESULT:::" in r.stdout
    result = json.loads(r.stdout.split(":::RESULT:::")[-1].splitlines()[0])
    assert result["ok"] is True and result["dry_run"] is True


def test_runner_dry_run_requires_base_model(tmp_path):
    r = _run_dry({"mode": "finetune", "base_model": "", "dry_run": True}, tmp_path)
    assert r.returncode == 1
    result = json.loads(r.stdout.split(":::RESULT:::")[-1].splitlines()[0])
    assert result["ok"] is False


def test_runner_missing_stack_real_run_errors(tmp_path):
    # A non-dry finetune with the ML stack absent must fail cleanly with code 3.
    ds = tmp_path / "ds.jsonl"
    ds.write_text(json.dumps({"prompt": "x", "completion": "y"}) + "\n", encoding="utf-8")
    r = _run_dry({"mode": "finetune", "base_model": "m",
                  "dataset_path": str(ds), "dry_run": False}, tmp_path)
    # If the stack happens to be installed this would proceed; assert on the
    # documented behaviour when it's absent.
    import importlib.util
    if importlib.util.find_spec("torch") is None:
        assert r.returncode == 3
        assert "ml_stack_missing" in r.stdout
