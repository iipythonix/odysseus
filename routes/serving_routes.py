"""Local model serving routes — launch/stop OpenAI-compatible model servers and
one-click-serve trained adapters. Admin-gated (spawns processes)."""

import asyncio
import logging
from typing import Optional

from fastapi import APIRouter, Request, HTTPException
from pydantic import BaseModel

from core.middleware import require_admin
from src import serving_manager

logger = logging.getLogger(__name__)


def _owner(request: Request) -> Optional[str]:
    u = getattr(request.state, "current_user", None)
    return None if u in (None, "api", "internal-tool") else u


class LaunchRequest(BaseModel):
    kind: str = "echo"          # echo | hf | command
    name: str = ""
    model: str = ""
    adapter: Optional[str] = None
    command: Optional[str] = None


def setup_serving_routes() -> APIRouter:
    router = APIRouter(prefix="/api/serving", tags=["serving"])

    @router.get("/presets")
    async def presets(request: Request):
        require_admin(request)
        return {"presets": serving_manager.presets()}

    @router.get("/servers")
    async def servers(request: Request):
        require_admin(request)
        return {"servers": await asyncio.to_thread(serving_manager.list_servers)}

    @router.post("/launch")
    async def launch(request: Request, req: LaunchRequest):
        require_admin(request)
        try:
            rec = await asyncio.to_thread(
                serving_manager.launch, req.kind, name=req.name, model=req.model,
                adapter=req.adapter, command=req.command, owner=_owner(request),
            )
        except ValueError as e:
            raise HTTPException(400, str(e))
        try:
            from src import audit
            audit.log_event("serving.launch", user=_owner(request), detail=f"{req.kind} {req.model or req.name}")
        except Exception:
            pass
        return rec

    @router.post("/from-training/{job_id}")
    async def from_training(request: Request, job_id: str):
        require_admin(request)
        try:
            return await asyncio.to_thread(serving_manager.from_training, job_id, _owner(request))
        except ValueError as e:
            raise HTTPException(400, str(e))

    @router.post("/{sid}/stop")
    async def stop(request: Request, sid: str):
        require_admin(request)
        if not await asyncio.to_thread(serving_manager.stop, sid):
            raise HTTPException(404, "server not found")
        return {"ok": True}

    @router.get("/{sid}/logs")
    async def logs(request: Request, sid: str):
        require_admin(request)
        return {"log": serving_manager.read_log(sid)}

    return router
