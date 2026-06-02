"""Training & distillation routes.

Exposes local fine-tuning (LoRA/QLoRA) and knowledge distillation as background
jobs. The heavy ML stack is optional — `/api/training/capabilities` reports what
is installed so the UI can gate accordingly, and jobs started without it fail
with a clear "install X" message rather than crashing the server.

All endpoints are admin-gated: training runs arbitrary model code, downloads
weights, and can saturate the machine.
"""

import asyncio
import importlib.util
import json
import logging
import os
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Request, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from core.middleware import require_admin
from services.training import jobs as training_jobs
from services.training import dataset as training_dataset

logger = logging.getLogger(__name__)

# Packages the ML training paths need. torch is listed separately because its
# install is hardware/CUDA-specific (the user picks the right wheel).
_ML_PACKAGES = ["torch", "transformers", "peft", "trl", "datasets", "accelerate", "bitsandbytes"]
# What the convenience installer is allowed to `pip install` (NOT torch).
_INSTALLABLE = {"transformers", "peft", "trl", "datasets", "accelerate", "bitsandbytes"}


def _installed(pkg: str) -> bool:
    try:
        return importlib.util.find_spec(pkg) is not None
    except Exception:
        return False


def _current_owner(request: Request) -> Optional[str]:
    u = getattr(request.state, "current_user", None)
    if u in (None, "api", "internal-tool"):
        return None
    return u


class HyperParams(BaseModel):
    epochs: float = 3
    learning_rate: float = 2e-4
    batch_size: int = 1
    grad_accum: int = 8
    max_seq_len: int = 1024
    lora_r: int = 16
    lora_alpha: int = 32
    lora_dropout: float = 0.05
    quantization: str = "4bit"      # "4bit" | "8bit" | "none"
    merge_adapter: bool = False
    logging_steps: int = 5
    push_to_hub: bool = False
    hub_repo_id: str = ""           # e.g. "username/my-finetune"


class FinetuneRequest(BaseModel):
    base_model: str
    dataset: str                     # dataset name under data/training/datasets, or absolute path
    label: Optional[str] = None
    hyperparams: HyperParams = HyperParams()
    dry_run: bool = False


class DistillTeacher(BaseModel):
    teacher_endpoint: str            # OpenAI-compatible base URL, e.g. http://localhost:8002/v1
    teacher_model: str
    teacher_api_key: Optional[str] = ""
    num_samples: int = 200
    temperature: float = 0.7
    max_tokens: int = 512
    system_prompt: Optional[str] = ""


class DistillRequest(BaseModel):
    base_model: str                  # the STUDENT to fine-tune
    prompts: str                     # dataset/prompts name or absolute path
    teacher: DistillTeacher
    label: Optional[str] = None
    hyperparams: HyperParams = HyperParams()
    dry_run: bool = False


class DatasetFromSessionsRequest(BaseModel):
    name: str = "from-chats"
    session_ids: Optional[List[str]] = None
    max_pairs: int = 0


class InstallRequest(BaseModel):
    packages: List[str]


class HfTokenRequest(BaseModel):
    token: str = ""


class HfDatasetRequest(BaseModel):
    repo_id: str
    split: str = "train"
    name: Optional[str] = None
    config: Optional[str] = None
    max_rows: int = 0


class EndpointSpec(BaseModel):
    url: str                      # OpenAI-compatible base URL (…/v1)
    model: str = ""
    key: Optional[str] = ""


class EvalRequest(BaseModel):
    a: EndpointSpec
    b: EndpointSpec
    judge: Optional[EndpointSpec] = None
    prompts: Optional[List[str]] = None
    dataset: Optional[str] = None
    max_n: int = 20


def _resolve_dataset(name: str) -> str:
    """Map a dataset name (or absolute path) to a real file under the datasets
    dir, rejecting traversal outside it."""
    if os.path.isabs(name):
        p = os.path.abspath(name)
        # absolute paths must still live under data/ to avoid reading arbitrary files
        data_root = os.path.abspath(str(training_dataset._DATA_DIR))
        if not p.startswith(data_root):
            raise HTTPException(400, "dataset path must be under the data directory")
        if not os.path.exists(p):
            raise HTTPException(404, f"dataset not found: {name}")
        return p
    safe = training_dataset._safe_name(name)
    p = training_dataset.DATASETS_DIR / safe
    if not p.exists():
        raise HTTPException(404, f"dataset not found: {safe}")
    return str(p)


def setup_training_routes() -> APIRouter:
    router = APIRouter(prefix="/api/training", tags=["training"])

    @router.get("/capabilities")
    async def capabilities(request: Request):
        """What's installed + what hardware is available. Drives UI readiness."""
        require_admin(request)
        pkgs = {p: _installed(p) for p in _ML_PACKAGES}
        # GPU/RAM via the hardware-fit service (best-effort).
        hw: Dict[str, Any] = {}
        try:
            from services.hwfit.hardware import detect_system

            sysinfo = await asyncio.to_thread(detect_system)
            hw = {
                "has_gpu": sysinfo.get("has_gpu"),
                "gpu_name": sysinfo.get("gpu_name"),
                "gpu_vram_gb": sysinfo.get("gpu_vram_gb"),
                "gpu_count": sysinfo.get("gpu_count"),
                "backend": sysinfo.get("backend"),
                "total_ram_gb": sysinfo.get("total_ram_gb"),
            }
        except Exception as e:  # noqa: BLE001
            logger.debug("hwfit detect failed: %s", e)
        core_ready = all(pkgs.get(p) for p in ["transformers", "peft", "trl", "datasets"])
        from services.training.hf import has_token
        return {
            "packages": pkgs,
            "torch_installed": pkgs.get("torch", False),
            "core_ready": core_ready,
            "ready": core_ready and pkgs.get("torch", False),
            "hardware": hw,
            "installable": sorted(_INSTALLABLE),
            "datasets_installed": pkgs.get("datasets", False),
            "hf_token_set": has_token(),
        }

    @router.post("/finetune")
    async def finetune(request: Request, req: FinetuneRequest):
        require_admin(request)
        dataset_path = _resolve_dataset(req.dataset)
        if not req.dry_run:
            v = training_dataset.validate_jsonl(dataset_path)
            if not v["ok"]:
                raise HTTPException(400, f"dataset invalid: {v['errors'] or 'empty'}")
        cfg = {
            "mode": "finetune",
            "base_model": req.base_model.strip(),
            "dataset_path": dataset_path,
            "label": req.label or req.base_model,
            "hyperparams": req.hyperparams.model_dump(),
            "dry_run": req.dry_run,
            "owner": _current_owner(request),
        }
        rec = await asyncio.to_thread(training_jobs.start_training, cfg)
        logger.info("Training job started: %s (finetune, dry_run=%s)", rec["id"], req.dry_run)
        try:
            from src import audit
            audit.log_event("training.finetune", user=_current_owner(request),
                            detail=f"{req.base_model} dataset={req.dataset}", meta={"job": rec["id"]})
        except Exception:
            pass
        return rec

    @router.post("/distill")
    async def distill(request: Request, req: DistillRequest):
        require_admin(request)
        prompts_path = _resolve_dataset(req.prompts)
        cfg = {
            "mode": "distill",
            "base_model": req.base_model.strip(),
            "dataset_path": prompts_path,           # prompts source
            "label": req.label or f"distill→{req.base_model}",
            "hyperparams": req.hyperparams.model_dump(),
            "dry_run": req.dry_run,
            "owner": _current_owner(request),
            "distill": {
                **req.teacher.model_dump(),
                "prompts_path": prompts_path,
            },
        }
        rec = await asyncio.to_thread(training_jobs.start_training, cfg)
        logger.info("Training job started: %s (distill, dry_run=%s)", rec["id"], req.dry_run)
        return rec

    @router.get("/jobs")
    async def list_jobs(request: Request):
        require_admin(request)
        owner = _current_owner(request)
        is_admin = True  # require_admin already enforced; admins see all
        jobs = await asyncio.to_thread(training_jobs.list_jobs, None if is_admin else owner)
        # Strip internal flags before returning.
        clean = []
        for r in jobs:
            r = {k: v for k, v in r.items() if not k.startswith("_")}
            clean.append(r)
        return {"jobs": clean}

    @router.get("/jobs/{job_id}")
    async def job_detail(request: Request, job_id: str):
        require_admin(request)
        rec = await asyncio.to_thread(training_jobs.get, job_id)
        if not rec:
            raise HTTPException(404, "job not found")
        rec = {k: v for k, v in rec.items() if not k.startswith("_")}
        rec["log"] = training_jobs.read_log(job_id, tail=400)
        return rec

    @router.get("/jobs/{job_id}/logs")
    async def job_logs(request: Request, job_id: str):
        """Stream the job log as SSE until the job finishes."""
        require_admin(request)
        rec = await asyncio.to_thread(training_jobs.get, job_id)
        if not rec:
            raise HTTPException(404, "job not found")

        async def gen():
            sent = 0
            while True:
                full = training_jobs.read_log(job_id)
                lines = full.splitlines()
                for line in lines[sent:]:
                    yield f"data: {json.dumps({'line': line})}\n\n"
                sent = len(lines)
                cur = await asyncio.to_thread(training_jobs.get, job_id)
                if not cur or cur.get("status") != "running":
                    status = cur.get("status") if cur else "gone"
                    yield f"data: {json.dumps({'done': True, 'status': status, 'result': (cur or {}).get('result')})}\n\n"
                    return
                if await request.is_disconnected():
                    return
                await asyncio.sleep(1.0)

        return StreamingResponse(gen(), media_type="text/event-stream")

    @router.post("/jobs/{job_id}/cancel")
    async def cancel_job(request: Request, job_id: str):
        require_admin(request)
        ok = await asyncio.to_thread(training_jobs.cancel, job_id)
        if not ok:
            raise HTTPException(404, "job not found")
        return {"ok": True}

    @router.delete("/jobs/{job_id}")
    async def delete_job(request: Request, job_id: str):
        require_admin(request)
        ok = await asyncio.to_thread(training_jobs.delete, job_id)
        if not ok:
            raise HTTPException(404, "job not found")
        return {"ok": True}

    # ----- datasets -----

    @router.get("/datasets")
    async def datasets(request: Request):
        require_admin(request)
        return {"datasets": await asyncio.to_thread(training_dataset.list_datasets)}

    @router.post("/datasets/from-sessions")
    async def dataset_from_sessions(request: Request, req: DatasetFromSessionsRequest):
        require_admin(request)
        owner = _current_owner(request)
        info = await asyncio.to_thread(
            training_dataset.build_from_sessions, owner, req.session_ids, req.name, req.max_pairs
        )
        if not info.get("ok"):
            raise HTTPException(400, info.get("error", "could not build dataset"))
        return info

    @router.post("/hf-token")
    async def set_hf_token(request: Request, body: HfTokenRequest):
        """Save (encrypted) or clear the HuggingFace token."""
        require_admin(request)
        from services.training import hf
        await asyncio.to_thread(hf.set_hf_token, body.token.strip())
        return {"ok": True, "set": bool(body.token.strip())}

    @router.post("/datasets/from-hf")
    async def dataset_from_hf(request: Request, req: HfDatasetRequest):
        """Pull a dataset from the HuggingFace Hub by id and save it locally."""
        require_admin(request)
        from services.training import hf
        try:
            return await asyncio.to_thread(
                hf.from_hf_hub, req.repo_id.strip(), req.split, req.name or "", req.config, req.max_rows
            )
        except RuntimeError as e:
            msg = str(e)
            raise HTTPException(503 if "not installed" in msg else 400, msg)
        except Exception as e:  # noqa: BLE001
            raise HTTPException(400, f"could not load dataset: {e}")

    @router.post("/datasets/upload")
    async def dataset_upload(request: Request):
        """Accept a raw JSONL body and save it as a named dataset."""
        require_admin(request)
        body = await request.json()
        name = (body.get("name") or "uploaded").strip()
        content = body.get("content") or ""
        rows = []
        for line in content.splitlines():
            line = line.strip()
            if not line:
                continue
            try:
                rows.append(json.loads(line))
            except json.JSONDecodeError:
                rows.append({"prompt": line})
        if not rows:
            raise HTTPException(400, "no rows parsed from content")
        info = await asyncio.to_thread(training_dataset.save_dataset, name, rows)
        return info

    # ----- dependency installer -----

    @router.post("/eval")
    async def evaluate(request: Request, req: EvalRequest):
        """Run prompts through two endpoints (A vs B) with an optional judge."""
        require_admin(request)
        from services.training import eval as training_eval
        prompts = list(req.prompts or [])
        if req.dataset:
            path = _resolve_dataset(req.dataset)
            import json as _json
            with open(path, "r", encoding="utf-8") as f:
                for line in f:
                    line = line.strip()
                    if not line:
                        continue
                    try:
                        obj = _json.loads(line)
                    except Exception:
                        prompts.append(line); continue
                    if obj.get("prompt"):
                        prompts.append(str(obj["prompt"]))
                    elif isinstance(obj.get("messages"), list):
                        users = [m.get("content") for m in obj["messages"] if m.get("role") == "user"]
                        if users:
                            prompts.append(str(users[-1]))
        if not prompts:
            raise HTTPException(400, "no prompts (provide prompts[] or a dataset)")
        return await training_eval.run_eval(
            prompts, req.a.model_dump(), req.b.model_dump(),
            judge=req.judge.model_dump() if req.judge else None, max_n=req.max_n,
        )

    @router.post("/install")
    async def install(request: Request, req: InstallRequest):
        """Launch a detached `pip install` job for whitelisted training libs.
        torch is intentionally excluded — install the right CUDA/CPU wheel
        yourself from pytorch.org."""
        require_admin(request)
        pkgs = [p for p in req.packages if p in _INSTALLABLE]
        if not pkgs:
            raise HTTPException(400, "no installable packages (torch must be installed manually)")
        rec = await asyncio.to_thread(training_jobs.start_install, pkgs, "pip install " + " ".join(pkgs))
        return rec

    return router
