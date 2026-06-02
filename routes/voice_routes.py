"""Voice mode — a thin LLM reply proxy for the hands-free /voice page.

The page does speech-to-text + text-to-speech in the browser (Web Speech API)
or via /api/speech (local engines); this proxy turns a transcript into a reply
using a chosen model endpoint, so voice chat works without wiring the full
session machinery.
"""

import logging
from typing import List, Optional

from fastapi import APIRouter, Request, HTTPException
from pydantic import BaseModel

logger = logging.getLogger(__name__)


class ReplyBody(BaseModel):
    text: str
    endpoint_id: Optional[str] = None
    model: Optional[str] = None
    system: Optional[str] = "You are a concise voice assistant. Keep replies short and spoken-friendly."


def setup_voice_routes() -> APIRouter:
    router = APIRouter(prefix="/api/voice", tags=["voice"])

    def _endpoints():
        from core.database import SessionLocal, ModelEndpoint
        db = SessionLocal()
        try:
            rows = db.query(ModelEndpoint).filter(ModelEndpoint.is_enabled == True).all()  # noqa: E712
            return [{"id": r.id, "name": r.name, "base_url": r.base_url,
                     "api_key": r.api_key, "model_type": getattr(r, "model_type", "llm")} for r in rows]
        finally:
            db.close()

    @router.get("/endpoints")
    async def endpoints(request: Request):
        return {"endpoints": [{"id": e["id"], "name": e["name"]} for e in _endpoints()
                              if (e.get("model_type") or "llm") == "llm"]}

    @router.post("/reply")
    async def reply(request: Request, body: ReplyBody):
        import httpx
        eps = _endpoints()
        ep = next((e for e in eps if e["id"] == body.endpoint_id), None) if body.endpoint_id else None
        if ep is None:
            ep = next((e for e in eps if (e.get("model_type") or "llm") == "llm"), None)
        if ep is None:
            raise HTTPException(400, "no model endpoint configured")
        base = ep["base_url"].rstrip("/")
        headers = {"Content-Type": "application/json"}
        if ep.get("api_key"):
            headers["Authorization"] = f"Bearer {ep['api_key']}"
        model = body.model or ""
        try:
            async with httpx.AsyncClient(timeout=60) as c:
                if not model:
                    try:
                        mr = await c.get(f"{base}/models", headers=headers)
                        model = (mr.json().get("data") or [{}])[0].get("id", "")
                    except Exception:
                        model = "default"
                messages = []
                if body.system:
                    messages.append({"role": "system", "content": body.system})
                messages.append({"role": "user", "content": body.text})
                r = await c.post(f"{base}/chat/completions", headers=headers,
                                 json={"model": model, "messages": messages})
                r.raise_for_status()
                return {"reply": r.json()["choices"][0]["message"]["content"], "model": model}
        except HTTPException:
            raise
        except Exception as e:  # noqa: BLE001
            raise HTTPException(502, f"LLM call failed: {e}")

    return router
