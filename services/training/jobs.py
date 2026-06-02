"""Training/install job management — cross-platform, restart-safe.

Jobs run as DETACHED subprocesses launched through `_wrap.py`, which records the
exit code to `<workdir>/status.json`. State is derived from that file plus a
liveness probe of the stored PID, so a uvicorn restart never loses a job. No
tmux, no bash — this works on Windows and POSIX alike.

Layout:
  data/training/jobs.json          -- index: job_id -> record
  data/training/<job_id>/          -- per-job workdir
      config.json                  -- training config (for "train" jobs)
      train.log                    -- combined stdout/stderr
      status.json                  -- {status, exit_code, ended_at} (written by _wrap)
      output/                      -- adapter / merged model (training jobs)
"""

from __future__ import annotations

import json
import os
import signal
import subprocess
import sys
import time
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional

from core.atomic_io import atomic_write_json

_DATA_DIR = Path(os.environ.get("DATA_DIR", "data"))
TRAIN_DIR = _DATA_DIR / "training"
_STORE = TRAIN_DIR / "jobs.json"
_WRAP = Path(__file__).with_name("_wrap.py")
_RUNNER = Path(__file__).with_name("runner.py")
_BASE_DIR = Path(__file__).resolve().parent.parent.parent  # repo root

# Keep finished records this long (their workdir/output is kept until the user
# deletes it; only the in-memory/json record is pruned).
_MAX_RECORDS = 200


def _load() -> Dict[str, Dict[str, Any]]:
    try:
        if _STORE.exists():
            return json.loads(_STORE.read_text(encoding="utf-8")) or {}
    except Exception:
        pass
    return {}


def _save(jobs: Dict[str, Dict[str, Any]]) -> None:
    atomic_write_json(str(_STORE), jobs, indent=2)


def _pid_alive(pid: Optional[int]) -> bool:
    """Liveness probe that never kills the process (see bg_jobs for the
    Windows os.kill footgun)."""
    if not pid:
        return False
    if os.name == "nt":
        import ctypes

        PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
        STILL_ACTIVE = 259
        kernel32 = ctypes.windll.kernel32
        handle = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
        if not handle:
            return False
        try:
            code = ctypes.c_ulong()
            if not kernel32.GetExitCodeProcess(handle, ctypes.byref(code)):
                return False
            return code.value == STILL_ACTIVE
        finally:
            kernel32.CloseHandle(handle)
    try:
        os.kill(pid, 0)
        return True
    except (OSError, ProcessLookupError):
        return False


def _kill_tree(pid: Optional[int]) -> None:
    if not pid:
        return
    if os.name == "nt":
        # taskkill /T terminates the whole process tree (wrapper + python +
        # any spawned workers), which a bare TerminateProcess would not.
        try:
            subprocess.run(
                ["taskkill", "/F", "/T", "/PID", str(pid)],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=15,
            )
        except Exception:
            pass
        return
    try:
        os.killpg(os.getpgid(pid), signal.SIGTERM)
    except Exception:
        try:
            os.kill(pid, signal.SIGTERM)
        except Exception:
            pass


def _spawn(workdir: Path, argv: List[str]) -> int:
    """Launch `argv` detached via _wrap.py, logging to <workdir>/train.log.
    Returns the PID of the wrapper process."""
    log_path = workdir / "train.log"
    logf = open(log_path, "ab")  # noqa: SIM115 — handle is owned by the child
    full = [sys.executable, "-u", str(_WRAP), str(workdir), *argv]
    # Force UTF-8 in the child so log prints / dataset writes never hit the
    # Windows cp1252 default, regardless of how the server itself was launched.
    child_env = dict(os.environ)
    child_env["PYTHONUTF8"] = "1"
    child_env["PYTHONIOENCODING"] = "utf-8"
    # Inject the configured HuggingFace token so from_pretrained / push_to_hub
    # can reach gated repos and push results.
    try:
        from services.training.hf import token_env
        child_env.update(token_env())
    except Exception:
        pass
    kwargs: Dict[str, Any] = dict(
        stdout=logf,
        stderr=subprocess.STDOUT,
        stdin=subprocess.DEVNULL,
        cwd=str(_BASE_DIR),
        env=child_env,
    )
    if os.name == "nt":
        # New process group + detached so it outlives the request and can be
        # killed as a tree via taskkill.
        kwargs["creationflags"] = 0x00000008 | 0x00000200  # DETACHED | NEW_PROCESS_GROUP
    else:
        kwargs["start_new_session"] = True
    try:
        proc = subprocess.Popen(full, **kwargs)
    finally:
        logf.close()  # the child keeps its own dup'd fd
    return proc.pid


def _new_job_dir() -> tuple[str, Path]:
    job_id = uuid.uuid4().hex[:12]
    workdir = TRAIN_DIR / job_id
    (workdir / "output").mkdir(parents=True, exist_ok=True)
    return job_id, workdir


def start_training(config: Dict[str, Any]) -> Dict[str, Any]:
    """Start a training/distillation job from a config dict. The config's
    dataset/prompts files must already be written (the route does that)."""
    job_id, workdir = _new_job_dir()
    config = dict(config)
    config["job_id"] = job_id
    config["output_dir"] = str(workdir / "output")
    config["workdir"] = str(workdir)
    cfg_path = workdir / "config.json"
    cfg_path.write_text(json.dumps(config, indent=2), encoding="utf-8")

    # The wrapper runs argv verbatim, so the runner needs its interpreter
    # prepended (it's a .py, not a native executable — bare it fails WinError 193).
    pid = _spawn(workdir, [sys.executable, str(_RUNNER), str(cfg_path)])
    rec = {
        "id": job_id,
        "kind": "train",
        "mode": config.get("mode", "finetune"),
        "label": config.get("label") or config.get("base_model", "training"),
        "base_model": config.get("base_model", ""),
        "owner": config.get("owner"),
        "status": "running",
        "pid": pid,
        "started_at": time.time(),
        "ended_at": None,
        "exit_code": None,
        "workdir": str(workdir),
        "output_dir": str(workdir / "output"),
        "dry_run": bool(config.get("dry_run")),
    }
    jobs = _load()
    jobs[job_id] = rec
    _save(jobs)
    return rec


def start_install(packages: List[str], label: str = "install") -> Dict[str, Any]:
    """Start a detached `pip install` job, logged like any other job."""
    job_id, workdir = _new_job_dir()
    argv = [sys.executable, "-m", "pip", "install", *packages]
    pid = _spawn(workdir, argv)
    rec = {
        "id": job_id,
        "kind": "install",
        "mode": "install",
        "label": label,
        "packages": packages,
        "status": "running",
        "pid": pid,
        "started_at": time.time(),
        "ended_at": None,
        "exit_code": None,
        "workdir": str(workdir),
    }
    jobs = _load()
    jobs[job_id] = rec
    _save(jobs)
    return rec


def _parse_result(workdir: Path) -> Optional[Dict[str, Any]]:
    """Pull the last ':::RESULT:::{json}' marker the runner emitted, if any."""
    log = workdir / "train.log"
    if not log.exists():
        return None
    try:
        text = log.read_text(encoding="utf-8", errors="replace")
    except Exception:
        return None
    marker = ":::RESULT:::"
    idx = text.rfind(marker)
    if idx == -1:
        return None
    line = text[idx + len(marker):].splitlines()[0].strip()
    try:
        return json.loads(line)
    except Exception:
        return None


def _reconcile(rec: Dict[str, Any]) -> bool:
    """Update a single running record from disk. Returns True if it changed."""
    if rec.get("status") != "running":
        return False
    workdir = Path(rec.get("workdir", ""))
    status_path = workdir / "status.json"
    if status_path.exists():
        try:
            st = json.loads(status_path.read_text(encoding="utf-8"))
        except Exception:
            st = {"status": "failed", "exit_code": 1}
        rec["status"] = "canceled" if rec.get("_cancel_requested") else st.get("status", "done")
        rec["exit_code"] = st.get("exit_code")
        rec["ended_at"] = st.get("ended_at") or time.time()
        rec["result"] = _parse_result(workdir)
        return True
    if not _pid_alive(rec.get("pid")):
        # Process gone without writing status — crashed/killed/OOM.
        rec["status"] = "canceled" if rec.get("_cancel_requested") else "failed"
        rec["exit_code"] = -1
        rec["ended_at"] = time.time()
        rec["died"] = not rec.get("_cancel_requested")
        return True
    return False


def refresh() -> Dict[str, Dict[str, Any]]:
    jobs = _load()
    changed = False
    for rec in jobs.values():
        if _reconcile(rec):
            changed = True
    # Prune oldest finished records beyond the cap.
    if len(jobs) > _MAX_RECORDS:
        finished = sorted(
            [r for r in jobs.values() if r.get("status") != "running"],
            key=lambda r: r.get("ended_at") or 0,
        )
        for r in finished[: len(jobs) - _MAX_RECORDS]:
            jobs.pop(r["id"], None)
            changed = True
    if changed:
        _save(jobs)
    return jobs


def list_jobs(owner: Optional[str] = None) -> List[Dict[str, Any]]:
    jobs = refresh()
    out = list(jobs.values())
    if owner is not None:
        out = [r for r in out if r.get("owner") in (owner, None) or r.get("kind") == "install"]
    out.sort(key=lambda r: r.get("started_at") or 0, reverse=True)
    return out


def get(job_id: str) -> Optional[Dict[str, Any]]:
    refresh()
    return _load().get(job_id)


def read_log(job_id: str, tail: Optional[int] = None) -> str:
    rec = _load().get(job_id)
    if not rec:
        return ""
    log = Path(rec.get("workdir", "")) / "train.log"
    if not log.exists():
        return ""
    try:
        text = log.read_text(encoding="utf-8", errors="replace")
    except Exception:
        return ""
    if tail:
        return "\n".join(text.splitlines()[-tail:])
    return text


def cancel(job_id: str) -> bool:
    jobs = _load()
    rec = jobs.get(job_id)
    if not rec:
        return False
    if rec.get("status") == "running":
        rec["_cancel_requested"] = True
        _kill_tree(rec.get("pid"))
        rec["status"] = "canceled"
        rec["ended_at"] = time.time()
        _save(jobs)
    return True


def delete(job_id: str) -> bool:
    """Remove the record AND its workdir (adapters/logs). Cancels first if live."""
    jobs = _load()
    rec = jobs.get(job_id)
    if not rec:
        return False
    if rec.get("status") == "running":
        _kill_tree(rec.get("pid"))
    workdir = Path(rec.get("workdir", ""))
    try:
        if workdir.exists() and workdir.is_dir() and str(workdir).startswith(str(TRAIN_DIR)):
            import shutil

            shutil.rmtree(workdir, ignore_errors=True)
    except Exception:
        pass
    jobs.pop(job_id, None)
    _save(jobs)
    return True
