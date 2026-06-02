"""Import MCP server configs from Claude Code / Claude Desktop / Codex.

Power users already maintain a list of MCP servers in their other agents. This
discovers those configs, normalises them to Odysseus's McpServer shape, and
imports them into the app's own MCP store (dedup by name). Used both by the
manual "Import" button and the optional auto-import-on-launch step.

Config locations:
  Claude Code     ~/.claude.json            (top-level mcpServers + projects.*.mcpServers)
  Claude Desktop  claude_desktop_config.json (%APPDATA%/Claude on Windows, ~/Library/... on macOS,
                                              ~/.config/Claude on Linux)
  Codex CLI       ~/.codex/config.toml       ([mcp_servers.<name>] tables)
"""

from __future__ import annotations

import json
import logging
import os
import sys
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional

logger = logging.getLogger(__name__)


# --------------------------------------------------------------- config paths
def _claude_code_path() -> Path:
    return Path.home() / ".claude.json"


def _claude_desktop_path() -> Path:
    if sys.platform == "win32":
        base = os.environ.get("APPDATA") or str(Path.home() / "AppData" / "Roaming")
        return Path(base) / "Claude" / "claude_desktop_config.json"
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / "Claude" / "claude_desktop_config.json"
    return Path.home() / ".config" / "Claude" / "claude_desktop_config.json"


def _codex_path() -> Path:
    return Path.home() / ".codex" / "config.toml"


def _cursor_path() -> Path:
    return Path.home() / ".cursor" / "mcp.json"


def _windsurf_path() -> Path:
    return Path.home() / ".codeium" / "windsurf" / "mcp_config.json"


def _vscode_path() -> Path:
    if sys.platform == "win32":
        base = os.environ.get("APPDATA") or str(Path.home() / "AppData" / "Roaming")
        return Path(base) / "Code" / "User" / "mcp.json"
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / "Code" / "User" / "mcp.json"
    return Path.home() / ".config" / "Code" / "User" / "mcp.json"


def sources() -> List[Dict[str, Any]]:
    """The config files we look at, with existence flags (for the UI)."""
    defs = [
        ("claude-code", "Claude Code", _claude_code_path()),
        ("claude-desktop", "Claude Desktop", _claude_desktop_path()),
        ("codex", "Codex CLI", _codex_path()),
        ("cursor", "Cursor", _cursor_path()),
        ("windsurf", "Windsurf", _windsurf_path()),
        ("vscode", "VS Code", _vscode_path()),
    ]
    return [{"id": i, "label": lbl, "path": str(p), "exists": p.exists()} for i, lbl, p in defs]


# --------------------------------------------------------------- normalisation
def _normalize(name: str, entry: Dict[str, Any], source: str) -> Optional[Dict[str, Any]]:
    """Map one MCP server entry to Odysseus's shape, or None if unusable."""
    if not isinstance(entry, dict):
        return None
    command = entry.get("command")
    url = entry.get("url")
    env = entry.get("env") if isinstance(entry.get("env"), dict) else {}
    # stringify env values (TOML/JSON may give non-strings)
    env = {str(k): str(v) for k, v in env.items()}
    if command:
        args = entry.get("args") or []
        if not isinstance(args, list):
            args = [str(args)]
        return {
            "name": str(name), "source": source, "transport": "stdio",
            "command": str(command), "args": [str(a) for a in args], "env": env, "url": None,
        }
    if url:
        # Odysseus's remote transport is "sse"; map http/streamable-http to it.
        return {
            "name": str(name), "source": source, "transport": "sse",
            "command": None, "args": [], "env": env, "url": str(url),
        }
    return None


def _read_json(path: Path) -> Dict[str, Any]:
    try:
        return json.loads(path.read_text(encoding="utf-8")) or {}
    except FileNotFoundError:
        return {}
    except Exception as e:  # noqa: BLE001
        logger.warning("mcp-import: failed to read %s: %s", path, e)
        return {}


def _servers_from_mcp_dict(d: Any, source: str) -> List[Dict[str, Any]]:
    out = []
    if isinstance(d, dict):
        for name, entry in d.items():
            norm = _normalize(name, entry, source)
            if norm:
                out.append(norm)
    return out


def _discover_claude_code() -> List[Dict[str, Any]]:
    data = _read_json(_claude_code_path())
    out = _servers_from_mcp_dict(data.get("mcpServers"), "claude-code")
    # Per-project server lists live under projects.<path>.mcpServers
    projects = data.get("projects")
    if isinstance(projects, dict):
        for proj in projects.values():
            if isinstance(proj, dict):
                out += _servers_from_mcp_dict(proj.get("mcpServers"), "claude-code")
    return out


def _discover_claude_desktop() -> List[Dict[str, Any]]:
    data = _read_json(_claude_desktop_path())
    return _servers_from_mcp_dict(data.get("mcpServers"), "claude-desktop")


def _discover_codex() -> List[Dict[str, Any]]:
    path = _codex_path()
    if not path.exists():
        return []
    try:
        import tomllib  # Python 3.11+
    except ModuleNotFoundError:
        try:
            import tomli as tomllib  # type: ignore
        except ModuleNotFoundError:
            logger.warning("mcp-import: no TOML parser available; skipping Codex")
            return []
    try:
        with open(path, "rb") as f:
            data = tomllib.load(f)
    except Exception as e:  # noqa: BLE001
        logger.warning("mcp-import: failed to parse %s: %s", path, e)
        return {}  # type: ignore
    return _servers_from_mcp_dict(data.get("mcp_servers"), "codex")


def _discover_json_source(path: Path, source: str) -> List[Dict[str, Any]]:
    """Cursor/Windsurf use `mcpServers`; VS Code uses `servers`. Accept both."""
    data = _read_json(path)
    return (_servers_from_mcp_dict(data.get("mcpServers"), source)
            + _servers_from_mcp_dict(data.get("servers"), source))


def discover() -> List[Dict[str, Any]]:
    """All MCP servers found across the supported agents, deduped by name
    (first source wins; the dropped sources are recorded in `also_in`)."""
    found = (
        _discover_claude_code()
        + _discover_claude_desktop()
        + _discover_codex()
        + _discover_json_source(_cursor_path(), "cursor")
        + _discover_json_source(_windsurf_path(), "windsurf")
        + _discover_json_source(_vscode_path(), "vscode")
    )
    by_name: Dict[str, Dict[str, Any]] = {}
    for s in found:
        key = s["name"]
        if key in by_name:
            by_name[key].setdefault("also_in", [])
            if s["source"] not in by_name[key]["also_in"]:
                by_name[key]["also_in"].append(s["source"])
        else:
            by_name[key] = dict(s)
    return list(by_name.values())


# --------------------------------------------------------------- import to DB
def _existing_names() -> set:
    from core.database import SessionLocal, McpServer

    db = SessionLocal()
    try:
        return {r.name for r in db.query(McpServer.name).all()}  # type: ignore
    finally:
        db.close()


def discover_annotated() -> Dict[str, Any]:
    """Discovery result annotated with whether each name already exists in
    Odysseus — for the import preview UI."""
    existing = _existing_names()
    servers = discover()
    for s in servers:
        s["exists"] = s["name"] in existing
    return {"sources": sources(), "servers": servers}


def _insert_or_update(server: Dict[str, Any], overwrite: bool) -> str:
    """Insert (or update if overwrite) one McpServer row. Returns the action:
    'added' | 'updated' | 'skipped', and sets server['id'] when known."""
    from core.database import SessionLocal, McpServer

    db = SessionLocal()
    try:
        existing = db.query(McpServer).filter(McpServer.name == server["name"]).first()
        if existing and not overwrite:
            server["id"] = existing.id
            return "skipped"
        if existing:
            existing.transport = server["transport"]
            existing.command = server.get("command")
            existing.args = json.dumps(server.get("args") or [])
            existing.env = json.dumps(server.get("env") or {})
            existing.url = server.get("url")
            existing.is_enabled = True
            db.commit()
            server["id"] = existing.id
            return "updated"
        sid = str(uuid.uuid4())[:8]
        row = McpServer(
            id=sid,
            name=server["name"],
            transport=server["transport"],
            command=server.get("command"),
            args=json.dumps(server.get("args") or []),
            env=json.dumps(server.get("env") or {}),
            url=server.get("url"),
            is_enabled=True,
        )
        db.add(row)
        db.commit()
        server["id"] = sid
        return "added"
    finally:
        db.close()


async def run_import(mcp_manager, names: Optional[List[str]] = None,
                     overwrite: bool = False, connect: bool = True) -> Dict[str, Any]:
    """Import discovered servers into the DB (and optionally connect them).

    `names` restricts to those server names (None = all). Idempotent: existing
    names are skipped unless `overwrite`."""
    servers = discover()
    if names is not None:
        wanted = set(names)
        servers = [s for s in servers if s["name"] in wanted]
    summary: Dict[str, Any] = {"added": [], "updated": [], "skipped": [],
                               "connected": [], "errors": [], "discovered": len(servers)}
    for s in servers:
        try:
            action = _insert_or_update(s, overwrite)
        except Exception as e:  # noqa: BLE001
            summary["errors"].append({"name": s["name"], "error": str(e)})
            continue
        summary[action].append(s["name"])
        if connect and action in ("added", "updated") and mcp_manager is not None:
            try:
                ok = await mcp_manager.connect_server(
                    server_id=s["id"], name=s["name"], transport=s["transport"],
                    command=s.get("command"), args=s.get("args") or [],
                    env=s.get("env") or {}, url=s.get("url"),
                )
                if ok:
                    summary["connected"].append(s["name"])
            except Exception as e:  # noqa: BLE001
                summary["errors"].append({"name": s["name"], "error": f"connect: {e}"})
    return summary


async def auto_import_on_startup(mcp_manager) -> None:
    """Run at launch when the `mcp_auto_import` setting is on. Imports without
    connecting — the regular connect_all_enabled() step that runs next picks the
    new rows up."""
    try:
        from src.settings import get_setting
        if not get_setting("mcp_auto_import", False):
            return
        summary = await run_import(mcp_manager, connect=False)
        if summary["added"] or summary["updated"]:
            logger.info("MCP auto-import: added %d, updated %d (from Claude/Codex)",
                        len(summary["added"]), len(summary["updated"]))
    except Exception as e:  # noqa: BLE001
        logger.warning("MCP auto-import failed (non-critical): %s", e)
