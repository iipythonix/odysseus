"""Prompt library — reusable prompt templates with {{variables}}.

Stored per-owner in data/prompt_library.json. Templates use {{name}} placeholders
which the UI fills in before inserting into a chat.
"""

from __future__ import annotations

import os
import re
import time
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional

from core.atomic_io import atomic_write_json

_DATA_DIR = Path(os.environ.get("DATA_DIR", "data"))
_FILE = _DATA_DIR / "prompt_library.json"

_VAR_RE = re.compile(r"\{\{\s*([a-zA-Z0-9_]+)\s*\}\}")


def _load() -> List[Dict[str, Any]]:
    try:
        if _FILE.exists():
            import json
            return json.loads(_FILE.read_text(encoding="utf-8")) or []
    except Exception:
        pass
    return []


def _save(items: List[Dict[str, Any]]) -> None:
    atomic_write_json(str(_FILE), items, indent=2)


def variables(body: str) -> List[str]:
    seen: List[str] = []
    for m in _VAR_RE.findall(body or ""):
        if m not in seen:
            seen.append(m)
    return seen


def list_prompts(owner: Optional[str]) -> List[Dict[str, Any]]:
    items = _load()
    out = [p for p in items if p.get("owner") in (owner, None)] if owner is not None else items
    for p in out:
        p["variables"] = variables(p.get("body", ""))
    out.sort(key=lambda p: p.get("updated", 0), reverse=True)
    return out


def save_prompt(owner: Optional[str], data: Dict[str, Any]) -> Dict[str, Any]:
    items = _load()
    pid = data.get("id")
    now = time.time()
    if pid:
        for p in items:
            if p["id"] == pid:
                p.update({
                    "title": data.get("title", p.get("title", "Untitled")),
                    "body": data.get("body", p.get("body", "")),
                    "tags": data.get("tags", p.get("tags", [])),
                    "updated": now,
                })
                _save(items)
                return p
    new = {
        "id": uuid.uuid4().hex[:10],
        "owner": owner,
        "title": data.get("title", "Untitled"),
        "body": data.get("body", ""),
        "tags": data.get("tags", []),
        "created": now,
        "updated": now,
    }
    items.append(new)
    _save(items)
    return new


def delete_prompt(owner: Optional[str], pid: str) -> bool:
    items = _load()
    new = [p for p in items if not (p["id"] == pid and (owner is None or p.get("owner") in (owner, None)))]
    if len(new) == len(items):
        return False
    _save(new)
    return True


def render(body: str, values: Dict[str, str]) -> str:
    return _VAR_RE.sub(lambda m: str(values.get(m.group(1), m.group(0))), body or "")
