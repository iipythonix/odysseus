"""ACP agent manager — configs, presets, and live sessions.

Parallels McpManager: persists agent definitions, exposes presets (including a
zero-install built-in demo agent and `pi`), and owns the lifetime of running
agent sessions. Each live session holds one AcpAgentClient subprocess.
"""

from __future__ import annotations

import asyncio
import logging
import os
import shlex
import sys
import time
import uuid
from pathlib import Path
from typing import Any, Awaitable, Callable, Dict, List, Optional

from core.atomic_io import atomic_write_json
from src.acp_client import AcpAgentClient, AcpError

logger = logging.getLogger(__name__)

_DATA_DIR = Path(os.environ.get("DATA_DIR", "data"))
_ACP_DIR = _DATA_DIR / "acp"
_AGENTS_FILE = _ACP_DIR / "agents.json"
_WORKSPACES = _ACP_DIR / "workspaces"
_MOCK = str(Path(__file__).resolve().parent.parent / "services" / "acp" / "mock_agent.py")

# How long an idle session lingers before it's reaped (subprocess killed).
_SESSION_IDLE_S = 1800


def _presets() -> List[Dict[str, Any]]:
    """Built-in agent presets. `command` is argv. Editable/overridable by the
    user; only the demo agent works with no external install."""
    return [
        {
            "id": "demo", "name": "Demo agent (built-in)", "builtin": True,
            "command": [sys.executable, _MOCK], "env": {}, "permission_mode": "allow",
            "desc": "A local ACP agent that ships with Odysseus — no install needed.",
        },
        {
            "id": "opencode", "name": "opencode", "builtin": True,
            "command": ["opencode", "acp"], "env": {}, "permission_mode": "allow",
            "desc": "The opencode coding agent over ACP (Odysseus's Agent is built on opencode; requires `opencode` on PATH).",
        },
        {
            "id": "pi", "name": "pi", "builtin": True,
            "command": ["pi", "--mode", "rpc"], "env": {}, "permission_mode": "allow",
            "desc": "The pi coding agent over ACP (requires `pi` on PATH; see pi-acp).",
        },
        {
            "id": "claude-code", "name": "Claude Code (ACP)", "builtin": True,
            "command": ["npx", "-y", "@zed-industries/claude-code-acp"], "env": {},
            "permission_mode": "allow",
            "desc": "Anthropic Claude Code via its ACP adapter (requires Node/npx).",
        },
        {
            "id": "gemini", "name": "Gemini CLI (ACP)", "builtin": True,
            "command": ["gemini", "--experimental-acp"], "env": {}, "permission_mode": "allow",
            "desc": "Google Gemini CLI in ACP mode (requires `gemini` on PATH).",
        },
        {
            "id": "odysseus", "name": "Odysseus (self, via LLM)", "builtin": True,
            "command": [sys.executable, str(Path(__file__).resolve().parent.parent
                                           / "services" / "acp" / "odysseus_acp_server.py")],
            "env": {}, "permission_mode": "allow",
            "desc": "Odysseus's own ACP agent — set ODYSSEUS_LLM_URL/MODEL in env to back it with a model.",
        },
    ]


class _Session:
    def __init__(self, token: str, agent_id: str, client: AcpAgentClient, acp_session_id: str, cwd: str):
        self.token = token
        self.agent_id = agent_id
        self.client = client
        self.acp_session_id = acp_session_id
        self.cwd = cwd
        self.created = time.time()
        self.last_used = time.time()
        self.lock = asyncio.Lock()  # one prompt at a time per session


class AcpManager:
    def __init__(self):
        _ACP_DIR.mkdir(parents=True, exist_ok=True)
        self._sessions: Dict[str, _Session] = {}

    # ----------------------------------------------------------- configs
    def _load_saved(self) -> List[Dict[str, Any]]:
        try:
            if _AGENTS_FILE.exists():
                import json
                return json.loads(_AGENTS_FILE.read_text(encoding="utf-8")) or []
        except Exception as e:  # noqa: BLE001
            logger.warning("acp: failed to load agents.json: %s", e)
        return []

    def _save_saved(self, agents: List[Dict[str, Any]]) -> None:
        atomic_write_json(str(_AGENTS_FILE), agents, indent=2)

    def list_agents(self) -> List[Dict[str, Any]]:
        """Presets first, then user-saved/overridden agents (by id)."""
        saved = {a["id"]: a for a in self._load_saved()}
        out = []
        for p in _presets():
            merged = dict(p)
            if p["id"] in saved:
                merged.update(saved[p["id"]])
                merged["builtin"] = True
            out.append(merged)
        for a in saved.values():
            if a["id"] not in {p["id"] for p in _presets()}:
                out.append(a)
        return out

    def get_agent(self, agent_id: str) -> Optional[Dict[str, Any]]:
        for a in self.list_agents():
            if a["id"] == agent_id:
                return a
        return None

    def save_agent(self, cfg: Dict[str, Any]) -> Dict[str, Any]:
        cfg = dict(cfg)
        if not cfg.get("id"):
            cfg["id"] = "agent-" + uuid.uuid4().hex[:8]
        if isinstance(cfg.get("command"), str):
            cfg["command"] = shlex.split(cfg["command"])
        cfg.setdefault("env", {})
        cfg.setdefault("permission_mode", "allow")
        saved = self._load_saved()
        saved = [a for a in saved if a["id"] != cfg["id"]]
        saved.append(cfg)
        self._save_saved(saved)
        return cfg

    def delete_agent(self, agent_id: str) -> bool:
        saved = self._load_saved()
        new = [a for a in saved if a["id"] != agent_id]
        if len(new) == len(saved):
            return False
        self._save_saved(new)
        return True

    # ----------------------------------------------------------- runtime
    def _build_client(self, agent: Dict[str, Any], cwd: str) -> AcpAgentClient:
        command = agent.get("command")
        if isinstance(command, str):
            command = shlex.split(command)
        return AcpAgentClient(
            command=command,
            env=agent.get("env") or {},
            cwd=cwd,
            permission_mode=agent.get("permission_mode", "allow"),
        )

    async def probe(self, agent_id: str) -> Dict[str, Any]:
        """Launch the agent, do the initialize handshake, return its info."""
        agent = self.get_agent(agent_id)
        if not agent:
            raise AcpError(f"unknown agent: {agent_id}")
        cwd = str(_WORKSPACES / ("probe-" + uuid.uuid4().hex[:6]))
        Path(cwd).mkdir(parents=True, exist_ok=True)
        client = self._build_client(agent, cwd)
        try:
            await client.start()
            result = await asyncio.wait_for(client.initialize(), timeout=30)
            return {
                "ok": True,
                "agent_info": client.agent_info,
                "agent_capabilities": client.agent_capabilities,
                "auth_methods": client.auth_methods,
                "protocol_version": result.get("protocolVersion"),
            }
        finally:
            await client.stop()

    async def start_session(self, agent_id: str, cwd: Optional[str] = None) -> Dict[str, Any]:
        agent = self.get_agent(agent_id)
        if not agent:
            raise AcpError(f"unknown agent: {agent_id}")
        token = uuid.uuid4().hex[:12]
        workspace = cwd or str(_WORKSPACES / token)
        Path(workspace).mkdir(parents=True, exist_ok=True)
        client = self._build_client(agent, workspace)
        await client.start()
        await asyncio.wait_for(client.initialize(), timeout=30)
        acp_sid = await asyncio.wait_for(client.new_session(workspace), timeout=30)
        self._sessions[token] = _Session(token, agent_id, client, acp_sid, workspace)
        logger.info("acp: started session %s for agent '%s'", token, agent_id)
        return {"token": token, "agent_id": agent_id, "cwd": workspace,
                "agent_info": client.agent_info}

    async def prompt(self, token: str, text: str,
                     on_update: Callable[[Dict[str, Any]], Awaitable[None]]) -> Dict[str, Any]:
        sess = self._sessions.get(token)
        if not sess:
            raise AcpError("session not found (start one first)")
        if not sess.client.alive:
            raise AcpError("agent process is no longer running")
        sess.last_used = time.time()
        blocks = [{"type": "text", "text": text}]
        async with sess.lock:
            result = await sess.client.prompt(sess.acp_session_id, blocks, on_update)
        sess.last_used = time.time()
        return result or {}

    async def cancel(self, token: str) -> bool:
        sess = self._sessions.get(token)
        if not sess:
            return False
        await sess.client.cancel(sess.acp_session_id)
        return True

    async def end_session(self, token: str) -> bool:
        sess = self._sessions.pop(token, None)
        if not sess:
            return False
        await sess.client.stop()
        return True

    def list_sessions(self) -> List[Dict[str, Any]]:
        return [{
            "token": s.token, "agent_id": s.agent_id, "cwd": s.cwd,
            "alive": s.client.alive, "created": s.created, "last_used": s.last_used,
        } for s in self._sessions.values()]

    async def sweep_idle(self) -> None:
        now = time.time()
        for token in [t for t, s in self._sessions.items() if now - s.last_used > _SESSION_IDLE_S]:
            logger.info("acp: reaping idle session %s", token)
            await self.end_session(token)

    async def shutdown(self) -> None:
        for token in list(self._sessions.keys()):
            await self.end_session(token)
