"""Workspace extras — usage analytics, prompt library, audit log, notifications.

Small self-contained features grouped into one router to keep app.py wiring
compact. Usage/prompts/notifications are per-user; audit is admin-only.
"""

import logging
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Request, HTTPException
from pydantic import BaseModel

from core.middleware import require_admin
from src import usage_stats, prompt_library, audit, notifier

logger = logging.getLogger(__name__)


def _user(request: Request) -> Optional[str]:
    u = getattr(request.state, "current_user", None)
    return None if u in (None, "api", "internal-tool") else u


def _is_admin(request: Request) -> bool:
    am = getattr(request.app.state, "auth_manager", None)
    u = _user(request)
    if not am:
        return True
    return bool(u and am.is_admin(u))


class PromptBody(BaseModel):
    id: Optional[str] = None
    title: str = "Untitled"
    body: str = ""
    tags: List[str] = []


class RenderBody(BaseModel):
    values: Dict[str, str] = {}


class TestNotify(BaseModel):
    title: str = "Test notification"
    message: str = "Hello from Odysseus"
    channel: Optional[str] = None


def setup_extras_routes() -> APIRouter:
    router = APIRouter(tags=["extras"])

    # ---- usage ----
    @router.get("/api/usage")
    async def usage(request: Request):
        return usage_stats.compute(owner=_user(request), is_admin=_is_admin(request))

    # ---- prompt library ----
    @router.get("/api/prompts")
    async def list_prompts(request: Request):
        return {"prompts": prompt_library.list_prompts(_user(request))}

    @router.post("/api/prompts")
    async def save_prompt(request: Request, body: PromptBody):
        return prompt_library.save_prompt(_user(request), body.model_dump())

    @router.delete("/api/prompts/{pid}")
    async def delete_prompt(request: Request, pid: str):
        if not prompt_library.delete_prompt(_user(request), pid):
            raise HTTPException(404, "prompt not found")
        return {"ok": True}

    @router.post("/api/prompts/{pid}/render")
    async def render_prompt(request: Request, pid: str, body: RenderBody):
        prompts = {p["id"]: p for p in prompt_library.list_prompts(_user(request))}
        if pid not in prompts:
            raise HTTPException(404, "prompt not found")
        return {"text": prompt_library.render(prompts[pid]["body"], body.values)}

    # ---- audit log (admin) ----
    @router.get("/api/audit")
    async def audit_log(request: Request, limit: int = 200, action: Optional[str] = None):
        require_admin(request)
        return {"entries": audit.read_recent(limit=limit, action=action), "actions": audit.actions()}

    # ---- notifications ----
    @router.get("/api/notifications")
    async def notifications(request: Request, unread_only: bool = True):
        return {"notifications": notifier.poll(unread_only=unread_only)}

    @router.post("/api/notifications/read")
    async def mark_read(request: Request):
        return {"marked": notifier.mark_all_read()}

    @router.post("/api/notifications/test")
    async def test_notify(request: Request, body: TestNotify):
        require_admin(request)
        await notifier.notify(body.title, body.message, channel=body.channel, url="/")
        return {"ok": True}

    return router
