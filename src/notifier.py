"""Push notifications — ntfy + an in-app browser queue.

`notify()` fans a message out to the configured channel(s): ntfy (HTTP POST to a
self-hosted ntfy server) and/or an in-app queue the SPA polls. `watch_jobs()` is
a startup loop that fires a notification when a training/ACP/scheduled job
finishes, so long runs tell you when they're done.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import time
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional

from core.atomic_io import atomic_write_json

logger = logging.getLogger(__name__)

_DATA_DIR = Path(os.environ.get("DATA_DIR", "data"))
_QUEUE_FILE = _DATA_DIR / "notifications.json"
_MAX_QUEUE = 100


def _ntfy_base() -> str:
    try:
        from src.settings import get_setting
        s = get_setting("ntfy_url", "")
        if s:
            return s.rstrip("/")
    except Exception:
        pass
    return os.environ.get("NTFY_URL", "http://localhost:8091").rstrip("/")


def _ntfy_topic() -> str:
    try:
        from src.settings import get_setting
        return get_setting("reminder_ntfy_topic", "Reminders") or "Reminders"
    except Exception:
        return "Reminders"


def _channel() -> str:
    try:
        from src.settings import get_setting
        return get_setting("notify_channel", get_setting("reminder_channel", "browser")) or "browser"
    except Exception:
        return "browser"


def _load_queue() -> List[Dict[str, Any]]:
    try:
        if _QUEUE_FILE.exists():
            return json.loads(_QUEUE_FILE.read_text(encoding="utf-8")) or []
    except Exception:
        pass
    return []


def _push_browser(title: str, message: str, url: Optional[str]) -> None:
    q = _load_queue()
    q.append({"id": uuid.uuid4().hex[:10], "title": title, "message": message,
              "url": url, "ts": time.time(), "read": False})
    atomic_write_json(str(_QUEUE_FILE), q[-_MAX_QUEUE:], indent=2)


async def _push_ntfy(title: str, message: str, url: Optional[str], priority: str, tags: str) -> None:
    try:
        import httpx
        headers = {"Title": title}
        if priority:
            headers["Priority"] = priority
        if tags:
            headers["Tags"] = tags
        if url:
            headers["Click"] = url
        async with httpx.AsyncClient(timeout=8) as c:
            await c.post(f"{_ntfy_base()}/{_ntfy_topic()}", content=message.encode("utf-8"), headers=headers)
    except Exception as e:  # noqa: BLE001
        logger.debug("ntfy notify failed: %s", e)


async def notify(title: str, message: str, *, url: Optional[str] = None,
                 priority: str = "default", tags: str = "", channel: Optional[str] = None) -> None:
    ch = channel or _channel()
    # browser queue is always written (cheap, lets the in-app bell work)
    try:
        _push_browser(title, message, url)
    except Exception as e:  # noqa: BLE001
        logger.debug("browser notify failed: %s", e)
    if ch in ("ntfy", "all"):
        await _push_ntfy(title, message, url, priority, tags)


# ------- in-app queue API helpers (used by routes) -------

def poll(unread_only: bool = True) -> List[Dict[str, Any]]:
    q = _load_queue()
    q = [n for n in q if not n.get("read")] if unread_only else q
    return list(reversed(q))


def mark_all_read() -> int:
    q = _load_queue()
    n = 0
    for item in q:
        if not item.get("read"):
            item["read"] = True
            n += 1
    if n:
        atomic_write_json(str(_QUEUE_FILE), q, indent=2)
    return n


# ------- completion watcher (startup task) -------

async def watch_jobs(poll_seconds: int = 20) -> None:
    """Fire a notification when a training/ACP/scheduled job finishes. Only
    notifies for jobs that end AFTER this loop starts (avoids restart spam)."""
    started = time.time()
    seen: set = set()
    while True:
        try:
            from services.training import jobs as tjobs
            for rec in tjobs.refresh().values():
                jid = rec.get("id")
                if rec.get("status") in ("done", "failed", "canceled") and jid not in seen:
                    seen.add(jid)
                    if (rec.get("ended_at") or 0) >= started:
                        ok = rec.get("status") == "done"
                        await notify(
                            f"Training {rec.get('status')}",
                            f"{rec.get('mode', 'job')} · {rec.get('label', jid)}",
                            url="/training", priority="default" if ok else "high",
                            tags="white_check_mark" if ok else "x",
                        )
        except Exception as e:  # noqa: BLE001
            logger.debug("watch_jobs tick failed: %s", e)
        await asyncio.sleep(poll_seconds)
