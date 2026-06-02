"""Agent Client Protocol (ACP) routes.

Lets Odysseus act as an ACP client: configure ACP coding agents (pi, Claude
Code, Gemini, or the built-in demo agent), probe them, open a session, and
stream a prompt turn's updates over SSE. Admin-gated — launching agents runs
arbitrary local processes with workspace filesystem access.
"""

import asyncio
import json
import logging
import time
import uuid
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Request, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from core.middleware import require_admin
from src.acp_client import AcpError
from src.acp_manager import AcpManager

logger = logging.getLogger(__name__)


def _is_loopback(request: Request) -> bool:
    host = request.client.host if request.client else None
    return host in ("127.0.0.1", "::1")


class AgentConfig(BaseModel):
    id: Optional[str] = None
    name: str
    command: Any                       # argv list or shell string
    env: Dict[str, str] = {}
    permission_mode: str = "allow"     # allow | reject
    desc: Optional[str] = ""


class StartSessionRequest(BaseModel):
    agent_id: str
    cwd: Optional[str] = None


class PromptRequest(BaseModel):
    message: str


def setup_acp_routes(acp_manager: AcpManager) -> APIRouter:
    router = APIRouter(prefix="/api/acp", tags=["acp"])

    @router.get("/agents")
    async def list_agents(request: Request):
        require_admin(request)
        return {"agents": acp_manager.list_agents()}

    @router.post("/agents")
    async def save_agent(request: Request, cfg: AgentConfig):
        require_admin(request)
        saved = acp_manager.save_agent(cfg.model_dump())
        return {"ok": True, "agent": saved}

    @router.delete("/agents/{agent_id}")
    async def delete_agent(request: Request, agent_id: str):
        require_admin(request)
        if not acp_manager.delete_agent(agent_id):
            raise HTTPException(404, "agent not found (presets can't be deleted)")
        return {"ok": True}

    @router.post("/agents/{agent_id}/probe")
    async def probe(request: Request, agent_id: str):
        require_admin(request)
        try:
            return await acp_manager.probe(agent_id)
        except AcpError as e:
            return {"ok": False, "error": str(e)}
        except asyncio.TimeoutError:
            return {"ok": False, "error": "timed out waiting for the agent to initialize"}
        except Exception as e:  # noqa: BLE001
            logger.warning("acp probe failed: %s", e)
            return {"ok": False, "error": str(e)}

    @router.get("/sessions")
    async def list_sessions(request: Request):
        require_admin(request)
        return {"sessions": acp_manager.list_sessions()}

    @router.post("/sessions")
    async def start_session(request: Request, req: StartSessionRequest):
        require_admin(request)
        try:
            return await acp_manager.start_session(req.agent_id, req.cwd)
        except AcpError as e:
            raise HTTPException(400, str(e))
        except asyncio.TimeoutError:
            raise HTTPException(504, "agent did not initialize in time")

    @router.delete("/sessions/{token}")
    async def end_session(request: Request, token: str):
        require_admin(request)
        await acp_manager.end_session(token)
        return {"ok": True}

    @router.post("/sessions/{token}/cancel")
    async def cancel(request: Request, token: str):
        require_admin(request)
        ok = await acp_manager.cancel(token)
        if not ok:
            raise HTTPException(404, "session not found")
        return {"ok": True}

    @router.post("/sessions/{token}/prompt")
    async def prompt(request: Request, token: str, req: PromptRequest):
        """Stream a prompt turn's session/update events as SSE, ending with the
        final stopReason (or an error)."""
        require_admin(request)
        q: asyncio.Queue = asyncio.Queue()

        async def on_update(update: Dict[str, Any]):
            await q.put({"update": update})

        async def run():
            try:
                result = await acp_manager.prompt(token, req.message, on_update)
                await q.put({"done": True, "result": result})
            except AcpError as e:
                await q.put({"error": str(e)})
            except Exception as e:  # noqa: BLE001
                logger.warning("acp prompt failed: %s", e)
                await q.put({"error": str(e)})

        task = asyncio.create_task(run())

        async def gen():
            try:
                while True:
                    try:
                        item = await asyncio.wait_for(q.get(), timeout=2.0)
                    except asyncio.TimeoutError:
                        if await request.is_disconnected():
                            await acp_manager.cancel(token)
                            return
                        continue
                    yield f"data: {json.dumps(item)}\n\n"
                    if "done" in item or "error" in item:
                        return
            finally:
                if not task.done():
                    task.cancel()

        return StreamingResponse(gen(), media_type="text/event-stream")

    # ----- OpenAI-compatible shim: use an ACP agent as a chat model -----
    # Auth-exempt path (registered in app.py) but loopback-only, so Odysseus's
    # own chat handler can call it while external callers cannot.

    async def _run_once(agent_id: str, user_text: str) -> str:
        sess = await acp_manager.start_session(agent_id)
        token = sess["token"]
        parts: List[str] = []

        async def on_update(u: Dict[str, Any]):
            if u.get("sessionUpdate") == "agent_message_chunk":
                parts.append((u.get("content") or {}).get("text", ""))
        try:
            await acp_manager.prompt(token, user_text, on_update)
        finally:
            await acp_manager.end_session(token)
        return "".join(parts)

    @router.get("/openai/{agent_id}/v1/models")
    async def shim_models(request: Request, agent_id: str):
        if not _is_loopback(request):
            raise HTTPException(403, "loopback only")
        return {"object": "list", "data": [{"id": agent_id, "object": "model"}]}

    @router.post("/openai/{agent_id}/v1/chat/completions")
    async def shim_chat(request: Request, agent_id: str):
        if not _is_loopback(request):
            raise HTTPException(403, "loopback only")
        body = await request.json()
        msgs = body.get("messages") or []
        user = ""
        for m in reversed(msgs):
            if m.get("role") == "user":
                c = m.get("content")
                user = " ".join(b.get("text", "") for b in c if isinstance(b, dict)) if isinstance(c, list) else (c or "")
                break
        try:
            text = await _run_once(agent_id, user)
        except AcpError as e:
            raise HTTPException(502, f"acp agent error: {e}")
        created = int(time.time())
        if body.get("stream"):
            async def gen():
                for i, word in enumerate(text.split(" ")):
                    delta = {"id": "acp", "object": "chat.completion.chunk", "created": created,
                             "model": agent_id,
                             "choices": [{"index": 0, "delta": {"content": (" " if i else "") + word}}]}
                    yield f"data: {json.dumps(delta)}\n\n"
                done = {"id": "acp", "object": "chat.completion.chunk", "created": created,
                        "model": agent_id, "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]}
                yield f"data: {json.dumps(done)}\n\n"
                yield "data: [DONE]\n\n"
            return StreamingResponse(gen(), media_type="text/event-stream")
        return {
            "id": "acp", "object": "chat.completion", "created": created, "model": agent_id,
            "choices": [{"index": 0, "message": {"role": "assistant", "content": text}, "finish_reason": "stop"}],
            "usage": {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0},
        }

    @router.post("/agents/{agent_id}/register-endpoint")
    async def register_endpoint(request: Request, agent_id: str):
        """Register this ACP agent as a chat model endpoint (via the loopback shim)."""
        require_admin(request)
        agent = acp_manager.get_agent(agent_id)
        if not agent:
            raise HTTPException(404, "agent not found")
        from core.database import SessionLocal, ModelEndpoint
        base = f"http://127.0.0.1:{request.url.port or 7000}/api/acp/openai/{agent_id}/v1"
        db = SessionLocal()
        try:
            eid = str(uuid.uuid4())[:8]
            db.add(ModelEndpoint(id=eid, name=f"ACP: {agent.get('name', agent_id)}",
                                 base_url=base, is_enabled=True, model_type="llm"))
            db.commit()
        finally:
            db.close()
        return {"ok": True, "endpoint_id": eid, "base_url": base, "model": agent_id}

    return router
