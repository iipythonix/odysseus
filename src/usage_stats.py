"""Usage & cost analytics.

Aggregates token usage already tracked on the Session rows (cumulative
input/output tokens per session) plus per-run task tokens, into model/owner/day
breakdowns. Optional per-1K pricing (from settings) turns tokens into cost.
"""

from __future__ import annotations

import logging
from collections import defaultdict
from datetime import datetime, timedelta
from typing import Any, Dict, List

logger = logging.getLogger(__name__)


def _pricing() -> Dict[str, Dict[str, float]]:
    """Optional {model: {in: $/1k, out: $/1k}} map from settings."""
    try:
        from src.settings import get_setting
        return get_setting("model_pricing", {}) or {}
    except Exception:
        return {}


def _cost(model: str, tin: int, tout: int, pricing: Dict[str, Dict[str, float]]) -> float:
    p = pricing.get(model) or pricing.get("*") or {}
    return round((tin / 1000.0) * p.get("in", 0) + (tout / 1000.0) * p.get("out", 0), 4)


def compute(owner: str | None = None, is_admin: bool = False) -> Dict[str, Any]:
    from core.database import SessionLocal, Session as DbSession, TaskRun

    pricing = _pricing()
    db = SessionLocal()
    try:
        q = db.query(DbSession)
        if owner is not None and not is_admin:
            q = q.filter((DbSession.owner == owner) | (DbSession.owner.is_(None)))
        sessions = q.all()

        totals = {"input": 0, "output": 0, "sessions": 0, "messages": 0, "cost": 0.0}
        by_model: Dict[str, Dict[str, Any]] = defaultdict(lambda: {"input": 0, "output": 0, "sessions": 0})
        by_owner: Dict[str, Dict[str, Any]] = defaultdict(lambda: {"input": 0, "output": 0, "sessions": 0})
        for s in sessions:
            tin = int(s.total_input_tokens or 0)
            tout = int(s.total_output_tokens or 0)
            totals["input"] += tin
            totals["output"] += tout
            totals["sessions"] += 1
            totals["messages"] += int(s.message_count or 0)
            totals["cost"] += _cost(s.model or "", tin, tout, pricing)
            m = by_model[s.model or "(unknown)"]
            m["input"] += tin; m["output"] += tout; m["sessions"] += 1
            o = by_owner[s.owner or "(shared)"]
            o["input"] += tin; o["output"] += tout; o["sessions"] += 1

        # Per-day agent token usage from task runs (these have real timestamps).
        since = datetime.utcnow() - timedelta(days=30)
        by_day: Dict[str, int] = defaultdict(int)
        try:
            runs = db.query(TaskRun).filter(TaskRun.started_at >= since).all()
            for r in runs:
                if r.tokens_used and r.started_at:
                    by_day[r.started_at.strftime("%Y-%m-%d")] += int(r.tokens_used)
        except Exception as e:  # noqa: BLE001
            logger.debug("usage by_day failed: %s", e)

        def _rows(d):
            return sorted(
                [{"key": k, **v, "cost": _cost(k, v["input"], v["output"], pricing)} for k, v in d.items()],
                key=lambda r: r["input"] + r["output"], reverse=True,
            )

        totals["cost"] = round(totals["cost"], 4)
        return {
            "totals": totals,
            "by_model": _rows(by_model),
            "by_owner": _rows(by_owner) if is_admin else [],
            "by_day": [{"day": k, "tokens": by_day[k]} for k in sorted(by_day)],
            "pricing_configured": bool(pricing),
        }
    finally:
        db.close()
