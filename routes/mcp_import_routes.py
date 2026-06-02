"""MCP import routes — pull MCP servers from Claude Code / Codex into Odysseus.

Discovery is a preview (what's in those config files, and which are already
configured here); import inserts them into the MCP store and connects the new
ones. Admin-gated — importing a stdio server is equivalent to registering an
arbitrary local executable.
"""

import logging
from typing import List, Optional

from fastapi import APIRouter, Request
from pydantic import BaseModel

from core.middleware import require_admin
from src import mcp_import

logger = logging.getLogger(__name__)


class ImportRequest(BaseModel):
    names: Optional[List[str]] = None   # None = import everything discovered
    overwrite: bool = False             # update servers that already exist by name


def setup_mcp_import_routes(mcp_manager) -> APIRouter:
    router = APIRouter(prefix="/api/mcp/import", tags=["mcp-import"])

    @router.get("/discover")
    async def discover(request: Request):
        """Preview: config files found + servers discovered (with an `exists`
        flag for ones already configured in Odysseus)."""
        require_admin(request)
        return mcp_import.discover_annotated()

    @router.post("")
    async def do_import(request: Request, req: ImportRequest):
        """Import discovered servers (and connect the new ones)."""
        require_admin(request)
        summary = await mcp_import.run_import(
            mcp_manager, names=req.names, overwrite=req.overwrite, connect=True
        )
        logger.info("MCP import: added=%d updated=%d skipped=%d connected=%d",
                    len(summary["added"]), len(summary["updated"]),
                    len(summary["skipped"]), len(summary["connected"]))
        try:
            from src import audit
            u = getattr(request.state, "current_user", None)
            audit.log_event("mcp.import", user=u,
                            detail=f"added={summary['added']} updated={summary['updated']}")
        except Exception:
            pass
        return summary

    return router
