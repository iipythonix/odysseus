"""Local model serving — launch OpenAI-compatible servers and register them.

Launches a model server (built-in echo, built-in transformers, or a user command
like llama.cpp / vLLM) as a detached cross-platform process (no tmux/ssh), then
registers a ModelEndpoint so the served model shows up in the picker. `from_training`
serves an adapter a training job produced. Stopping kills the process tree.
"""

from __future__ import annotations

import json
import logging
import os
import signal
import socket
import subprocess
import sys
import time
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional

from core.atomic_io import atomic_write_json

logger = logging.getLogger(__name__)

_DATA_DIR = Path(os.environ.get("DATA_DIR", "data"))
_SERVE_DIR = _DATA_DIR / "serving"
_STORE = _SERVE_DIR / "servers.json"
_BASE_DIR = Path(__file__).resolve().parent.parent
_ECHO = _BASE_DIR / "services" / "serving" / "echo_server.py"
_HF = _BASE_DIR / "services" / "serving" / "hf_server.py"


def _free_port() -> int:
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


def _pid_alive(pid: Optional[int]) -> bool:
    if not pid:
        return False
    if os.name == "nt":
        import ctypes
        h = ctypes.windll.kernel32.OpenProcess(0x1000, False, pid)
        if not h:
            return False
        try:
            code = ctypes.c_ulong()
            if not ctypes.windll.kernel32.GetExitCodeProcess(h, ctypes.byref(code)):
                return False
            return code.value == 259
        finally:
            ctypes.windll.kernel32.CloseHandle(h)
    try:
        os.kill(pid, 0)
        return True
    except (OSError, ProcessLookupError):
        return False


def _kill_tree(pid: Optional[int]) -> None:
    if not pid:
        return
    if os.name == "nt":
        subprocess.run(["taskkill", "/F", "/T", "/PID", str(pid)],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return
    try:
        os.killpg(os.getpgid(pid), signal.SIGTERM)
    except Exception:
        try:
            os.kill(pid, signal.SIGTERM)
        except Exception:
            pass


def _load() -> Dict[str, Dict[str, Any]]:
    try:
        if _STORE.exists():
            return json.loads(_STORE.read_text(encoding="utf-8")) or {}
    except Exception:
        pass
    return {}


def _save(d: Dict[str, Dict[str, Any]]) -> None:
    atomic_write_json(str(_STORE), d, indent=2)


def presets() -> List[Dict[str, Any]]:
    return [
        {"id": "echo", "name": "Echo (built-in test model)", "kind": "echo",
         "desc": "A zero-install OpenAI-compatible echo server — verifies the serve→chat loop."},
        {"id": "hf", "name": "HuggingFace model (transformers)", "kind": "hf",
         "desc": "Serve any HF causal LM (+ optional LoRA adapter). Needs torch/transformers."},
        {"id": "llamacpp", "name": "llama.cpp server", "kind": "command",
         "command": "llama-server --model {model} --host 127.0.0.1 --port {port}",
         "desc": "Serve a GGUF via llama-server (must be on PATH).",
         "options": [
             {"key": "ngl", "label": "GPU layers", "type": "number", "default": 999,
              "flag": "-ngl {v}", "help": "999 = offload all layers to the GPU"},
             {"key": "ctx", "label": "Context size", "type": "number", "default": 4096, "flag": "--ctx-size {v}"},
             {"key": "parallel", "label": "Parallel slots", "type": "number", "default": 1, "flag": "--parallel {v}"},
             {"key": "flash", "label": "Flash attention", "type": "bool", "default": True, "flag": "--flash-attn"},
             {"key": "cont", "label": "Continuous batching", "type": "bool", "default": True, "flag": "--cont-batching"},
             {"key": "jinja", "label": "Tool calling (Jinja)", "type": "bool", "default": False, "flag": "--jinja"},
         ]},
        {"id": "vllm", "name": "vLLM", "kind": "command",
         "command": "python -m vllm.entrypoints.openai.api_server --model {model} --port {port}",
         "desc": "High-throughput serving (needs vLLM + GPU).",
         "options": [
             {"key": "gpu_util", "label": "GPU memory util", "type": "number", "default": 0.9,
              "step": 0.05, "min": 0.1, "max": 1.0, "flag": "--gpu-memory-utilization {v}"},
             {"key": "max_len", "label": "Max model len", "type": "number", "default": "",
              "flag": "--max-model-len {v}", "help": "blank = auto"},
             {"key": "dtype", "label": "Dtype", "type": "select", "default": "auto",
              "choices": ["auto", "bfloat16", "float16"], "flag": "--dtype {v}", "skip": "auto"},
             {"key": "quant", "label": "Quantization", "type": "select", "default": "none",
              "choices": ["none", "awq", "gptq", "fp8"], "flag": "--quantization {v}", "skip": "none"},
             {"key": "tp", "label": "Tensor parallel (GPUs)", "type": "number", "default": 1, "flag": "--tensor-parallel-size {v}"},
             {"key": "tools", "label": "Tool calling", "type": "bool", "default": False,
              "flag": "--enable-auto-tool-choice --tool-call-parser hermes"},
         ]},
    ]


def _spawn(argv: List[str], log_path: Path) -> int:
    logf = open(log_path, "ab")  # noqa: SIM115
    env = dict(os.environ)
    env["PYTHONUTF8"] = "1"
    try:
        from services.training.hf import token_env
        env.update(token_env())  # let hf_server reach gated repos
    except Exception:
        pass
    kwargs: Dict[str, Any] = dict(stdout=logf, stderr=subprocess.STDOUT,
                                  stdin=subprocess.DEVNULL, cwd=str(_BASE_DIR), env=env)
    if os.name == "nt":
        kwargs["creationflags"] = 0x00000008 | 0x00000200
    else:
        kwargs["start_new_session"] = True
    try:
        proc = subprocess.Popen(argv, **kwargs)
    finally:
        logf.close()
    return proc.pid


def _register_endpoint(name: str, base_url: str, owner: Optional[str]) -> Optional[str]:
    try:
        from core.database import SessionLocal, ModelEndpoint
        db = SessionLocal()
        try:
            eid = str(uuid.uuid4())[:8]
            ep = ModelEndpoint(id=eid, name=name, base_url=base_url, is_enabled=True,
                               model_type="llm", owner=owner)
            db.add(ep)
            db.commit()
            return eid
        finally:
            db.close()
    except Exception as e:  # noqa: BLE001
        logger.warning("serving: endpoint registration failed: %s", e)
        return None


def _delete_endpoint(eid: Optional[str]) -> None:
    if not eid:
        return
    try:
        from core.database import SessionLocal, ModelEndpoint
        db = SessionLocal()
        try:
            db.query(ModelEndpoint).filter(ModelEndpoint.id == eid).delete()
            db.commit()
        finally:
            db.close()
    except Exception:
        pass


def launch(kind: str, *, name: str = "", model: str = "", adapter: Optional[str] = None,
           command: Optional[str] = None, register: bool = True,
           owner: Optional[str] = None) -> Dict[str, Any]:
    sid = uuid.uuid4().hex[:10]
    workdir = _SERVE_DIR / sid
    workdir.mkdir(parents=True, exist_ok=True)
    port = _free_port()
    label = name or model or kind
    if kind == "echo":
        argv = [sys.executable, "-u", str(_ECHO), "--port", str(port), "--model", label]
    elif kind == "hf":
        if not model:
            raise ValueError("hf serving needs a model")
        argv = [sys.executable, "-u", str(_HF), "--port", str(port), "--model", model, "--name", label]
        if adapter:
            argv += ["--adapter", adapter]
    elif kind == "command":
        if not command:
            raise ValueError("command serving needs a command template")
        import shlex
        argv = shlex.split(command.replace("{port}", str(port)).replace("{model}", model))
    else:
        raise ValueError(f"unknown serving kind: {kind}")

    pid = _spawn(argv, workdir / "server.log")
    base_url = f"http://127.0.0.1:{port}/v1"
    endpoint_id = _register_endpoint(label, base_url, owner) if register else None
    rec = {
        "id": sid, "kind": kind, "name": label, "model": model, "adapter": adapter,
        "port": port, "base_url": base_url, "pid": pid, "endpoint_id": endpoint_id,
        "owner": owner, "started_at": time.time(), "workdir": str(workdir),
    }
    servers = _load()
    servers[sid] = rec
    _save(servers)
    logger.info("serving: launched %s (%s) on %s", label, kind, base_url)
    return rec


def from_training(job_id: str, owner: Optional[str] = None) -> Dict[str, Any]:
    """Serve the adapter a training job produced (base model + LoRA output)."""
    from services.training import jobs as tjobs
    rec = tjobs.get(job_id)
    if not rec:
        raise ValueError("training job not found")
    cfg_path = Path(rec["workdir"]) / "config.json"
    cfg = json.loads(cfg_path.read_text(encoding="utf-8")) if cfg_path.exists() else {}
    base = cfg.get("base_model")
    if not base:
        raise ValueError("training job has no base_model")
    adapter = rec.get("output_dir")
    name = f"{(base.split('/')[-1])}-ft"
    return launch("hf", name=name, model=base, adapter=adapter, owner=owner)


def list_servers() -> List[Dict[str, Any]]:
    servers = _load()
    changed = False
    for rec in servers.values():
        alive = _pid_alive(rec.get("pid"))
        new_status = "running" if alive else "stopped"
        if rec.get("status") != new_status:
            rec["status"] = new_status
            changed = True
    if changed:
        _save(servers)
    out = list(servers.values())
    out.sort(key=lambda r: r.get("started_at") or 0, reverse=True)
    return out


def stop(sid: str) -> bool:
    servers = _load()
    rec = servers.get(sid)
    if not rec:
        return False
    _kill_tree(rec.get("pid"))
    _delete_endpoint(rec.get("endpoint_id"))
    rec["status"] = "stopped"
    servers.pop(sid, None)
    _save(servers)
    return True


def read_log(sid: str, tail: int = 200) -> str:
    rec = _load().get(sid)
    if not rec:
        return ""
    log = Path(rec["workdir"]) / "server.log"
    if not log.exists():
        return ""
    try:
        return "\n".join(log.read_text(encoding="utf-8", errors="replace").splitlines()[-tail:])
    except Exception:
        return ""


def shutdown_all() -> None:
    for rec in _load().values():
        _kill_tree(rec.get("pid"))
