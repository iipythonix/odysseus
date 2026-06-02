"""Training dataset helpers — build/validate/list JSONL datasets.

Datasets live under data/training/datasets/<name>.jsonl. Each line is one of:
  {"messages": [{"role": "...", "content": "..."}, ...]}   (chat — preferred)
  {"prompt": "...", "completion": "..."}
  {"prompt": "..."}                                         (prompts-only, for distill)
"""

from __future__ import annotations

import json
import os
import re
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

_DATA_DIR = Path(os.environ.get("DATA_DIR", "data"))
DATASETS_DIR = _DATA_DIR / "training" / "datasets"


def _safe_name(name: str) -> str:
    name = re.sub(r"[^A-Za-z0-9._-]", "_", (name or "").strip()) or "dataset"
    if not name.endswith(".jsonl"):
        name += ".jsonl"
    return name


def list_datasets() -> List[Dict[str, Any]]:
    DATASETS_DIR.mkdir(parents=True, exist_ok=True)
    out = []
    for p in sorted(DATASETS_DIR.glob("*.jsonl")):
        try:
            lines = sum(1 for _ in p.open("r", encoding="utf-8", errors="replace"))
        except Exception:
            lines = 0
        out.append({
            "name": p.name,
            "path": str(p),
            "rows": lines,
            "size": p.stat().st_size,
            "modified": p.stat().st_mtime,
        })
    out.sort(key=lambda d: d["modified"], reverse=True)
    return out


def validate_jsonl(path: str, max_errors: int = 5) -> Dict[str, Any]:
    """Lightweight structural validation. Returns {ok, rows, errors[]}."""
    rows = 0
    errors: List[str] = []
    try:
        with open(path, "r", encoding="utf-8") as f:
            for i, line in enumerate(f, 1):
                line = line.strip()
                if not line:
                    continue
                rows += 1
                try:
                    obj = json.loads(line)
                except json.JSONDecodeError as e:
                    if len(errors) < max_errors:
                        errors.append(f"line {i}: invalid JSON ({e.msg})")
                    continue
                if not (isinstance(obj.get("messages"), list)
                        or obj.get("prompt") is not None
                        or obj.get("text") is not None):
                    if len(errors) < max_errors:
                        errors.append(f"line {i}: needs one of 'messages', 'prompt', 'text'")
    except FileNotFoundError:
        return {"ok": False, "rows": 0, "errors": ["file not found"]}
    return {"ok": not errors and rows > 0, "rows": rows, "errors": errors}


def save_dataset(name: str, rows: List[Dict[str, Any]]) -> Dict[str, Any]:
    DATASETS_DIR.mkdir(parents=True, exist_ok=True)
    path = DATASETS_DIR / _safe_name(name)
    with open(path, "w", encoding="utf-8") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    return {"name": path.name, "path": str(path), "rows": len(rows)}


def save_prompts(name: str, prompts: List[str]) -> Dict[str, Any]:
    rows = [{"prompt": p} for p in prompts if (p or "").strip()]
    return save_dataset(name, rows)


def build_from_sessions(
    owner: Optional[str],
    session_ids: Optional[List[str]] = None,
    name: str = "from-chats",
    max_pairs: int = 0,
) -> Dict[str, Any]:
    """Build a chat-format dataset from stored conversations.

    Pairs each user turn with the assistant reply that follows it, within a
    session, ordered by time. Restricted to the caller's own sessions unless
    `owner` is None (admin/no-auth)."""
    from core.database import SessionLocal, ChatMessage, Session as DbSession

    db = SessionLocal()
    try:
        sq = db.query(DbSession)
        if owner is not None:
            sq = sq.filter((DbSession.owner == owner) | (DbSession.owner.is_(None)))
        if session_ids:
            sq = sq.filter(DbSession.id.in_(session_ids))
        sessions = sq.all()
        rows: List[Dict[str, Any]] = []
        for s in sessions:
            msgs = (
                db.query(ChatMessage)
                .filter(ChatMessage.session_id == s.id)
                .order_by(ChatMessage.timestamp.asc())
                .all()
            )
            pending_user: Optional[str] = None
            for m in msgs:
                role = (m.role or "").lower()
                content = m.content or ""
                if role == "user":
                    pending_user = content
                elif role == "assistant" and pending_user is not None:
                    if pending_user.strip() and content.strip():
                        rows.append({"messages": [
                            {"role": "user", "content": pending_user},
                            {"role": "assistant", "content": content},
                        ]})
                    pending_user = None
            if max_pairs and len(rows) >= max_pairs:
                rows = rows[:max_pairs]
                break
        if not rows:
            return {"ok": False, "error": "no user/assistant pairs found", "rows": 0}
        stamp = time.strftime("%Y%m%d-%H%M%S")
        info = save_dataset(f"{name}-{stamp}", rows)
        info["ok"] = True
        return info
    finally:
        db.close()
