"""Headless browser tool (optional Playwright).

A single shared headless Chromium the agent (or a user) can drive: navigate,
screenshot, extract text, click. Playwright is optional — if it isn't installed
the capabilities probe reports it and actions return a clear "install" error
instead of crashing.

    pip install playwright && playwright install chromium
"""

from __future__ import annotations

import asyncio
import base64
import importlib.util
import logging
from typing import Any, Dict, Optional

logger = logging.getLogger(__name__)

_state: Dict[str, Any] = {"pw": None, "browser": None, "page": None}
_lock = asyncio.Lock()


def available() -> bool:
    try:
        return importlib.util.find_spec("playwright") is not None
    except Exception:
        return False


def capabilities() -> Dict[str, Any]:
    return {"available": available(), "open": _state["page"] is not None}


async def _ensure_page():
    if not available():
        raise RuntimeError("Playwright not installed — run: pip install playwright && playwright install chromium")
    if _state["page"] is not None:
        return _state["page"]
    from playwright.async_api import async_playwright
    pw = await async_playwright().start()
    browser = await pw.chromium.launch(headless=True)
    page = await browser.new_page(viewport={"width": 1280, "height": 800})
    _state.update(pw=pw, browser=browser, page=page)
    return page


async def navigate(url: str) -> Dict[str, Any]:
    if "://" not in url:
        url = "https://" + url
    async with _lock:
        page = await _ensure_page()
        await page.goto(url, wait_until="domcontentloaded", timeout=30000)
        return {"url": page.url, "title": await page.title()}


async def screenshot_b64() -> str:
    async with _lock:
        if _state["page"] is None:
            raise RuntimeError("no page open")
        png = await _state["page"].screenshot(full_page=False)
        return base64.b64encode(png).decode("ascii")


async def extract_text(max_chars: int = 8000) -> str:
    async with _lock:
        if _state["page"] is None:
            raise RuntimeError("no page open")
        text = await _state["page"].inner_text("body")
        return (text or "")[:max_chars]


async def click(selector: str) -> Dict[str, Any]:
    async with _lock:
        if _state["page"] is None:
            raise RuntimeError("no page open")
        await _state["page"].click(selector, timeout=10000)
        return {"url": _state["page"].url, "title": await _state["page"].title()}


async def close() -> None:
    async with _lock:
        try:
            if _state["browser"]:
                await _state["browser"].close()
            if _state["pw"]:
                await _state["pw"].stop()
        except Exception:
            pass
        _state.update(pw=None, browser=None, page=None)
