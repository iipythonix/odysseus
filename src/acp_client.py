"""Agent Client Protocol (ACP) client.

ACP (https://agentclientprotocol.com) lets a client drive a coding agent over
JSON-RPC 2.0 on stdio. The client launches the agent as a subprocess, writes
requests to its stdin and reads from its stdout; messages are newline-delimited
JSON (one compact object per line, no embedded newlines). stderr is logs.

This is the CLIENT side: Odysseus spawns an agent (e.g. `pi --mode rpc`) and
drives it, the same way it already acts as an MCP client. No third-party SDK —
just asyncio + json, so it adds no dependencies and runs on Windows.

Implemented:
  * initialize handshake + protocol-version negotiation
  * session/new, session/prompt (streamed via callback), session/cancel
  * inbound agent→client requests: session/request_permission,
    fs/read_text_file, fs/write_text_file (sandboxed to the session cwd)
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
from pathlib import Path
from typing import Any, Awaitable, Callable, Dict, List, Optional

logger = logging.getLogger(__name__)

PROTOCOL_VERSION = 1
UpdateCallback = Callable[[Dict[str, Any]], Awaitable[None]]


class AcpError(Exception):
    pass


class AcpAgentClient:
    """Drives a single ACP agent subprocess."""

    def __init__(
        self,
        command: List[str],
        env: Optional[Dict[str, str]] = None,
        cwd: Optional[str] = None,
        permission_mode: str = "allow",   # allow | reject
        fs_access: bool = True,
    ):
        if not command:
            raise AcpError("agent command is empty")
        self.command = command
        self.env = env or {}
        self.cwd = cwd
        self.permission_mode = permission_mode
        self.fs_access = fs_access

        self._proc: Optional[asyncio.subprocess.Process] = None
        self._reader_task: Optional[asyncio.Task] = None
        self._stderr_task: Optional[asyncio.Task] = None
        self._next_id = 0
        self._pending: Dict[int, asyncio.Future] = {}
        self._write_lock = asyncio.Lock()
        # session_id -> callback for streaming session/update notifications
        self._update_cbs: Dict[str, UpdateCallback] = {}
        self._session_cwd: Dict[str, str] = {}
        self.agent_info: Dict[str, Any] = {}
        self.agent_capabilities: Dict[str, Any] = {}
        self.auth_methods: List[Any] = []
        self.stderr_lines: List[str] = []

    # ------------------------------------------------------------------ spawn
    async def start(self) -> None:
        child_env = dict(os.environ)
        child_env.update({k: str(v) for k, v in self.env.items()})
        # Keep the agent's own stdout clean for the protocol; force UTF-8.
        child_env.setdefault("PYTHONUTF8", "1")
        try:
            self._proc = await asyncio.create_subprocess_exec(
                *self.command,
                stdin=asyncio.subprocess.PIPE,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
                cwd=self.cwd,
                env=child_env,
            )
        except FileNotFoundError as e:
            raise AcpError(f"agent command not found: {self.command[0]}") from e
        except Exception as e:  # noqa: BLE001
            raise AcpError(f"failed to launch agent: {e}") from e
        self._reader_task = asyncio.create_task(self._read_loop())
        self._stderr_task = asyncio.create_task(self._read_stderr())

    async def stop(self) -> None:
        for t in (self._reader_task, self._stderr_task):
            if t:
                t.cancel()
        if self._proc and self._proc.returncode is None:
            try:
                self._proc.terminate()
                try:
                    await asyncio.wait_for(self._proc.wait(), timeout=5)
                except asyncio.TimeoutError:
                    self._proc.kill()
            except ProcessLookupError:
                pass
        for fut in self._pending.values():
            if not fut.done():
                fut.set_exception(AcpError("client stopped"))
        self._pending.clear()

    @property
    def alive(self) -> bool:
        return bool(self._proc) and self._proc.returncode is None

    # ------------------------------------------------------------------ io
    async def _send(self, obj: Dict[str, Any]) -> None:
        if not self._proc or not self._proc.stdin:
            raise AcpError("agent not running")
        line = json.dumps(obj, ensure_ascii=False).replace("\n", " ") + "\n"
        async with self._write_lock:
            self._proc.stdin.write(line.encode("utf-8"))
            await self._proc.stdin.drain()

    async def _request(self, method: str, params: Dict[str, Any], timeout: float = 120) -> Any:
        self._next_id += 1
        rid = self._next_id
        fut: asyncio.Future = asyncio.get_event_loop().create_future()
        self._pending[rid] = fut
        await self._send({"jsonrpc": "2.0", "id": rid, "method": method, "params": params})
        try:
            return await asyncio.wait_for(fut, timeout=timeout)
        finally:
            self._pending.pop(rid, None)

    async def _notify(self, method: str, params: Dict[str, Any]) -> None:
        await self._send({"jsonrpc": "2.0", "method": method, "params": params})

    async def _read_stderr(self) -> None:
        assert self._proc and self._proc.stderr
        while True:
            line = await self._proc.stderr.readline()
            if not line:
                break
            text = line.decode("utf-8", errors="replace").rstrip()
            if text:
                self.stderr_lines = (self.stderr_lines + [text])[-200:]
                logger.debug("acp-agent stderr: %s", text)

    async def _read_loop(self) -> None:
        assert self._proc and self._proc.stdout
        while True:
            line = await self._proc.stdout.readline()
            if not line:
                break  # EOF — agent exited
            line = line.strip()
            if not line:
                continue
            try:
                msg = json.loads(line)
            except json.JSONDecodeError:
                logger.warning("acp: non-JSON line from agent: %r", line[:200])
                continue
            await self._dispatch(msg)
        # stdout closed — fail any pending requests
        for fut in self._pending.values():
            if not fut.done():
                fut.set_exception(AcpError("agent closed the connection"))

    async def _dispatch(self, msg: Dict[str, Any]) -> None:
        # Response to one of our requests?
        if "id" in msg and ("result" in msg or "error" in msg) and "method" not in msg:
            fut = self._pending.get(msg["id"])
            if fut and not fut.done():
                if "error" in msg:
                    fut.set_exception(AcpError(str(msg["error"])))
                else:
                    fut.set_result(msg.get("result"))
            return
        method = msg.get("method")
        if method is None:
            return
        params = msg.get("params") or {}
        # Inbound request (has id) vs notification (no id)
        if "id" in msg:
            try:
                result = await self._handle_request(method, params)
                await self._send({"jsonrpc": "2.0", "id": msg["id"], "result": result})
            except Exception as e:  # noqa: BLE001
                await self._send({"jsonrpc": "2.0", "id": msg["id"],
                                  "error": {"code": -32603, "message": str(e)}})
        else:
            await self._handle_notification(method, params)

    # ----------------------------------------------- agent→client requests
    async def _handle_request(self, method: str, params: Dict[str, Any]) -> Any:
        if method == "session/request_permission":
            return self._permission_decision(params)
        if method == "fs/read_text_file":
            return {"content": self._fs_read(params)}
        if method == "fs/write_text_file":
            self._fs_write(params)
            return None
        raise AcpError(f"unsupported client method: {method}")

    async def _handle_notification(self, method: str, params: Dict[str, Any]) -> None:
        if method == "session/update":
            sid = params.get("sessionId")
            cb = self._update_cbs.get(sid)
            if cb:
                await cb(params.get("update") or {})

    def _permission_decision(self, params: Dict[str, Any]) -> Dict[str, Any]:
        options = params.get("options") or []
        want = "allow" if self.permission_mode == "allow" else "reject"
        chosen = None
        for opt in options:
            if str(opt.get("kind", "")).startswith(want):
                chosen = opt.get("optionId")
                break
        if chosen is None and options and want == "allow":
            chosen = options[0].get("optionId")
        if chosen is None:
            return {"outcome": {"outcome": "cancelled"}}
        return {"outcome": {"outcome": "selected", "optionId": chosen}}

    def _safe_path(self, session_id: str, path: str) -> Path:
        base = Path(self._session_cwd.get(session_id) or self.cwd or ".").resolve()
        p = Path(path)
        full = (p if p.is_absolute() else base / p).resolve()
        if base not in full.parents and full != base:
            raise AcpError("path escapes the session workspace")
        return full

    def _fs_read(self, params: Dict[str, Any]) -> str:
        if not self.fs_access:
            raise AcpError("filesystem access disabled")
        full = self._safe_path(params.get("sessionId", ""), params.get("path", ""))
        text = full.read_text(encoding="utf-8", errors="replace")
        line = params.get("line")
        limit = params.get("limit")
        if line is not None or limit is not None:
            lines = text.splitlines()
            start = max(0, int(line or 1) - 1)
            end = start + int(limit) if limit is not None else None
            text = "\n".join(lines[start:end])
        return text

    def _fs_write(self, params: Dict[str, Any]) -> None:
        if not self.fs_access:
            raise AcpError("filesystem access disabled")
        full = self._safe_path(params.get("sessionId", ""), params.get("path", ""))
        full.parent.mkdir(parents=True, exist_ok=True)
        full.write_text(params.get("content", ""), encoding="utf-8")

    # ------------------------------------------------------------ protocol
    async def initialize(self) -> Dict[str, Any]:
        result = await self._request("initialize", {
            "protocolVersion": PROTOCOL_VERSION,
            "clientCapabilities": {
                "fs": {"readTextFile": self.fs_access, "writeTextFile": self.fs_access},
                "terminal": False,
            },
            "clientInfo": {"name": "odysseus", "title": "Odysseus", "version": "1.0.0"},
        })
        result = result or {}
        self.agent_info = result.get("agentInfo") or {}
        self.agent_capabilities = result.get("agentCapabilities") or {}
        self.auth_methods = result.get("authMethods") or []
        agent_ver = result.get("protocolVersion")
        if agent_ver is not None and agent_ver != PROTOCOL_VERSION:
            logger.info("acp: agent negotiated protocol v%s (we requested v%s)",
                        agent_ver, PROTOCOL_VERSION)
        return result

    async def authenticate(self, method_id: str) -> Any:
        return await self._request("authenticate", {"methodId": method_id})

    async def new_session(self, cwd: str, mcp_servers: Optional[List[Any]] = None) -> str:
        cwd_abs = str(Path(cwd).resolve())
        Path(cwd_abs).mkdir(parents=True, exist_ok=True)
        result = await self._request("session/new", {
            "cwd": cwd_abs,
            "mcpServers": mcp_servers or [],
        })
        sid = (result or {}).get("sessionId")
        if not sid:
            raise AcpError("agent did not return a sessionId")
        self._session_cwd[sid] = cwd_abs
        return sid

    async def prompt(self, session_id: str, blocks: List[Dict[str, Any]],
                     on_update: UpdateCallback, timeout: float = 600) -> Dict[str, Any]:
        """Send a prompt and stream session/update notifications to `on_update`
        until the turn ends. Returns the result ({stopReason})."""
        self._update_cbs[session_id] = on_update
        try:
            return await self._request("session/prompt",
                                       {"sessionId": session_id, "prompt": blocks},
                                       timeout=timeout)
        finally:
            self._update_cbs.pop(session_id, None)

    async def cancel(self, session_id: str) -> None:
        await self._notify("session/cancel", {"sessionId": session_id})
