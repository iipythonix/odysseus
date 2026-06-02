"""Browser tool routes — drive a headless Chromium with a live screenshot view.
Admin-gated (it can fetch arbitrary URLs from the host)."""

import logging
from typing import Optional

from fastapi import APIRouter, Request, HTTPException
from pydantic import BaseModel

from core.middleware import require_admin
from src import browser_tool

logger = logging.getLogger(__name__)


class NavBody(BaseModel):
    url: str


class ClickBody(BaseModel):
    selector: str


def setup_browser_routes() -> APIRouter:
    router = APIRouter(prefix="/api/browser", tags=["browser"])

    @router.get("/capabilities")
    async def caps(request: Request):
        require_admin(request)
        return browser_tool.capabilities()

    @router.post("/navigate")
    async def navigate(request: Request, body: NavBody):
        require_admin(request)
        try:
            return await browser_tool.navigate(body.url)
        except Exception as e:  # noqa: BLE001
            raise HTTPException(400, str(e))

    @router.get("/screenshot")
    async def screenshot(request: Request):
        require_admin(request)
        try:
            return {"image": await browser_tool.screenshot_b64()}
        except Exception as e:  # noqa: BLE001
            raise HTTPException(400, str(e))

    @router.get("/text")
    async def text(request: Request):
        require_admin(request)
        try:
            return {"text": await browser_tool.extract_text()}
        except Exception as e:  # noqa: BLE001
            raise HTTPException(400, str(e))

    @router.post("/click")
    async def click(request: Request, body: ClickBody):
        require_admin(request)
        try:
            return await browser_tool.click(body.selector)
        except Exception as e:  # noqa: BLE001
            raise HTTPException(400, str(e))

    @router.post("/close")
    async def close(request: Request):
        require_admin(request)
        await browser_tool.close()
        return {"ok": True}

    return router
