"""Append-only audit log.

Records security-relevant actions (logins, admin changes, shell/tool exec,
model serving, imports) to data/audit.jsonl. One JSON object per line; reads
return most-recent-first. Best-effort — logging must never break a request.
"""

from __future__ import annotations

import json
import logging
import os
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

logger = logging.getLogger(__name__)

_DATA_DIR = Path(os.environ.get("DATA_DIR", "data"))
_AUDIT_FILE = _DATA_DIR / "audit.jsonl"
_MAX_BYTES = 5_000_000  # rotate at ~5 MB


def _rotate_if_needed() -> None:
    try:
        if _AUDIT_FILE.exists() and _AUDIT_FILE.stat().st_size > _MAX_BYTES:
            bak = _AUDIT_FILE.with_suffix(".jsonl.1")
            try:
                bak.unlink(missing_ok=True)
            except Exception:
                pass
            _AUDIT_FILE.rename(bak)
    except Exception:
        pass


def log_event(action: str, user: Optional[str] = None, detail: str = "",
              meta: Optional[Dict[str, Any]] = None) -> None:
    """Append an audit entry. Never raises."""
    try:
        _DATA_DIR.mkdir(parents=True, exist_ok=True)
        _rotate_if_needed()
        entry = {
            "ts": time.time(),
            "action": action,
            "user": user,
            "detail": detail[:2000] if detail else "",
        }
        if meta:
            entry["meta"] = meta
        with open(_AUDIT_FILE, "a", encoding="utf-8") as f:
            f.write(json.dumps(entry, ensure_ascii=False) + "\n")
    except Exception as e:  # noqa: BLE001
        logger.debug("audit log_event failed: %s", e)


def read_recent(limit: int = 200, action: Optional[str] = None,
                user: Optional[str] = None) -> List[Dict[str, Any]]:
    """Most-recent-first audit entries, optionally filtered."""
    rows: List[Dict[str, Any]] = []
    for path in (_AUDIT_FILE, _AUDIT_FILE.with_suffix(".jsonl.1")):
        if not path.exists():
            continue
        try:
            with open(path, "r", encoding="utf-8", errors="replace") as f:
                for line in f:
                    line = line.strip()
                    if not line:
                        continue
                    try:
                        rows.append(json.loads(line))
                    except json.JSONDecodeError:
                        continue
        except Exception:
            continue
    rows.reverse()
    if action:
        rows = [r for r in rows if r.get("action") == action]
    if user:
        rows = [r for r in rows if r.get("user") == user]
    return rows[:limit]


def actions() -> List[str]:
    """Distinct action names present (for filter UI)."""
    return sorted({r.get("action", "") for r in read_recent(limit=2000) if r.get("action")})
