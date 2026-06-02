"""Knowledge base routes — local RAG with citations (fastembed + numpy)."""

import asyncio
import logging
from typing import Optional

from fastapi import APIRouter, Request, HTTPException
from pydantic import BaseModel

from src import knowledge_base as kb

logger = logging.getLogger(__name__)


def _owner(request: Request) -> Optional[str]:
    u = getattr(request.state, "current_user", None)
    return None if u in (None, "api", "internal-tool") else u


class CreateKB(BaseModel):
    name: str = "Untitled"


class AddText(BaseModel):
    source: str = "text"
    text: str


class AddFile(BaseModel):
    path: str


class Query(BaseModel):
    q: str
    k: int = 5


def setup_knowledge_routes() -> APIRouter:
    router = APIRouter(prefix="/api/kb", tags=["knowledge"])

    @router.get("")
    async def list_kbs(request: Request):
        return {"kbs": kb.list_kbs(_owner(request))}

    @router.post("")
    async def create(request: Request, body: CreateKB):
        return kb.create_kb(body.name, _owner(request))

    @router.delete("/{kb_id}")
    async def delete(request: Request, kb_id: str):
        if not kb.delete_kb(kb_id, _owner(request)):
            raise HTTPException(404, "not found")
        return {"ok": True}

    @router.post("/{kb_id}/add-text")
    async def add_text(request: Request, kb_id: str, body: AddText):
        try:
            return await asyncio.to_thread(kb.add_text, kb_id, body.source, body.text)
        except ValueError as e:
            raise HTTPException(400, str(e))

    @router.post("/{kb_id}/add-file")
    async def add_file(request: Request, kb_id: str, body: AddFile):
        from core.middleware import require_admin
        require_admin(request)  # reading arbitrary server paths is admin-only
        try:
            return await asyncio.to_thread(kb.add_file, kb_id, body.path)
        except ValueError as e:
            raise HTTPException(400, str(e))

    @router.post("/{kb_id}/query")
    async def query(request: Request, kb_id: str, body: Query):
        try:
            return await asyncio.to_thread(kb.query, kb_id, body.q, body.k)
        except ValueError as e:
            raise HTTPException(404, str(e))

    return router
