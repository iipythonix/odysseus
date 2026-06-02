"""Doctor — aggregated configuration & dependency health checks.

`GET /api/doctor` returns a list of checks, each with a status (ok/warn/error),
a human detail string, and zero or more `fixes` the UI renders as one-click
actions:

  - install   → POST /api/training/install with `packages` (background pip job)
  - external  → open `url` in a new tab (e.g. pytorch.org)
  - link      → navigate to an internal `route` (e.g. /training)
  - command   → copy a shell `command` to the clipboard

The goal: every "deps missing" / misconfiguration warning the app surfaces
elsewhere has a discoverable, actionable path to resolution in one place.

Admin-gated — the fixes (pip installs) run arbitrary install code, matching the
training routes' posture.
"""

import asyncio
import importlib.util
import logging
import os
from typing import Any, Dict, List

from fastapi import APIRouter, Request

from core.middleware import require_admin

logger = logging.getLogger(__name__)

# Mirror the training stack. torch is special — its wheel is CUDA/CPU-specific,
# so it's never auto-installed (the user picks the right build from pytorch.org).
_ML_PACKAGES = ["torch", "transformers", "peft", "trl", "datasets", "accelerate", "bitsandbytes"]
_INSTALLABLE = {"transformers", "peft", "trl", "datasets", "accelerate", "bitsandbytes"}
_PYTORCH_URL = "https://pytorch.org/get-started/locally/"


def _installed(pkg: str) -> bool:
    try:
        return importlib.util.find_spec(pkg) is not None
    except Exception:
        return False


def setup_doctor_routes(memory_vector=None) -> APIRouter:
    router = APIRouter(tags=["doctor"])

    def _check_training_stack() -> Dict[str, Any]:
        present = {p: _installed(p) for p in _ML_PACKAGES}
        missing = [p for p in _ML_PACKAGES if not present[p]]
        installable_missing = [p for p in missing if p in _INSTALLABLE]
        torch_missing = not present["torch"]
        core = ("transformers", "peft", "trl", "datasets")

        if not missing:
            status, detail = "ok", "All training libraries installed."
        elif all(present[p] for p in core) and torch_missing and not installable_missing:
            status = "warn"
            detail = "Core libraries present; only PyTorch is missing (CPU / dry-runs work without it)."
        else:
            status = "error"
            detail = "Missing: " + ", ".join(missing) + "."

        fixes: List[Dict[str, Any]] = []
        if installable_missing:
            fixes.append({
                "kind": "install",
                "label": f"Install {', '.join(installable_missing)}",
                "packages": installable_missing,
            })
            fixes.append({
                "kind": "command",
                "label": "…or in a terminal",
                "command": "pip install " + " ".join(installable_missing),
            })
        if torch_missing:
            fixes.append({
                "kind": "external",
                "label": "Install PyTorch (pick your CUDA build)",
                "url": _PYTORCH_URL,
            })
        return {
            "id": "training-stack", "category": "Training",
            "label": "Local fine-tuning / distillation stack",
            "status": status, "detail": detail, "fixes": fixes,
        }

    def _check_hf_token() -> Dict[str, Any]:
        try:
            from services.training.hf import has_token
            ok = has_token()
        except Exception:
            ok = False
        if ok:
            return {
                "id": "hf-token", "category": "Training", "label": "HuggingFace token",
                "status": "ok", "detail": "Token set — gated repos and Hub pushes available.",
                "fixes": [],
            }
        return {
            "id": "hf-token", "category": "Training", "label": "HuggingFace token",
            "status": "warn",
            "detail": "Not set — only needed for gated models or pushing results to the Hub.",
            "fixes": [{"kind": "link", "label": "Add token in Training", "route": "/training"}],
        }

    def _check_memory_vector() -> Dict[str, Any]:
        healthy = bool(memory_vector and getattr(memory_vector, "healthy", False))
        if healthy:
            try:
                n = memory_vector.count()
            except Exception:
                n = "?"
            return {
                "id": "memory-vector", "category": "Memory",
                "label": "Semantic memory (vector search)",
                "status": "ok", "detail": f"Online — {n} memories indexed.", "fixes": [],
            }

        err = (getattr(memory_vector, "error", None) or "") if memory_vector else ""
        fixes: List[Dict[str, Any]] = []
        if not _installed("chromadb"):
            detail = "ChromaDB client not installed — semantic recall is off (keyword memory still works)."
            fixes.append({"kind": "command", "label": "Install ChromaDB client",
                          "command": "pip install chromadb-client"})
        elif "connect" in err.lower() or "heartbeat" in err.lower():
            host = os.getenv("CHROMADB_HOST", "localhost")
            port = os.getenv("CHROMADB_PORT", "8100")
            detail = (f"ChromaDB server not reachable at {host}:{port} — semantic recall is off "
                      "until it's running (keyword memory still works).")
            fixes.append({"kind": "command", "label": "Start a local ChromaDB server",
                          "command": f"chroma run --host {host} --port {port}"})
        else:
            detail = ("Vector memory unavailable"
                      + (f": {err}" if err else " (still warming up or no embedding backend)")
                      + " — keyword memory still works.")
        return {
            "id": "memory-vector", "category": "Memory",
            "label": "Semantic memory (vector search)",
            "status": "warn", "detail": detail, "fixes": fixes,
        }

    async def _check_gpu() -> Dict[str, Any]:
        try:
            from services.hwfit.hardware import detect_system
            info = await asyncio.to_thread(detect_system)
        except Exception as e:  # noqa: BLE001
            return {
                "id": "gpu", "category": "Hardware", "label": "GPU / accelerator",
                "status": "warn", "detail": f"Could not detect hardware: {e}", "fixes": [],
            }
        if info.get("has_gpu"):
            detail = f"{info.get('gpu_name')} · {info.get('gpu_vram_gb')} GB VRAM × {info.get('gpu_count')}"
            return {"id": "gpu", "category": "Hardware", "label": "GPU / accelerator",
                    "status": "ok", "detail": detail, "fixes": []}
        return {
            "id": "gpu", "category": "Hardware", "label": "GPU / accelerator",
            "status": "warn",
            "detail": "No CUDA GPU detected — local training and serving will be slow or impractical.",
            "fixes": [],
        }

    @router.get("/api/doctor")
    async def doctor(request: Request):
        require_admin(request)
        checks: List[Dict[str, Any]] = []
        for fn in (_check_training_stack, _check_hf_token, _check_memory_vector):
            try:
                checks.append(fn())
            except Exception as e:  # noqa: BLE001 — one bad check shouldn't sink the page
                logger.warning("doctor check failed: %s", e)
        try:
            checks.append(await _check_gpu())
        except Exception as e:  # noqa: BLE001
            logger.warning("doctor gpu check failed: %s", e)

        summary = {"ok": 0, "warn": 0, "error": 0}
        for c in checks:
            summary[c["status"]] = summary.get(c["status"], 0) + 1
        return {"checks": checks, "summary": summary}

    return router
