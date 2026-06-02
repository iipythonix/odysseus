"""Tests for the ACP (Agent Client Protocol) client + manager.

Offline — they drive the bundled mock ACP agent (services/acp/mock_agent.py)
over real stdio, so the full handshake/session/prompt path is exercised with no
external agent installed.
"""

import sys
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parent.parent
MOCK = str(REPO / "services" / "acp" / "mock_agent.py")


# ── pure helpers ───────────────────────────────────────────────

def test_permission_decision_allow_and_reject():
    from src.acp_client import AcpAgentClient

    opts = {"options": [
        {"optionId": "a", "kind": "allow_once"},
        {"optionId": "r", "kind": "reject_once"},
    ]}
    allow = AcpAgentClient(command=["x"], permission_mode="allow")._permission_decision(opts)
    assert allow == {"outcome": {"outcome": "selected", "optionId": "a"}}
    reject = AcpAgentClient(command=["x"], permission_mode="reject")._permission_decision(opts)
    assert reject == {"outcome": {"outcome": "selected", "optionId": "r"}}


def test_safe_path_blocks_traversal(tmp_path):
    from src.acp_client import AcpAgentClient, AcpError

    cli = AcpAgentClient(command=["x"], cwd=str(tmp_path))
    cli._session_cwd["s"] = str(tmp_path)
    assert cli._safe_path("s", "ok.txt") == (tmp_path / "ok.txt").resolve()
    with pytest.raises(AcpError):
        cli._safe_path("s", "../../etc/passwd")


def test_presets_listed(tmp_path, monkeypatch):
    import src.acp_manager as am

    monkeypatch.setattr(am, "_ACP_DIR", tmp_path)
    monkeypatch.setattr(am, "_AGENTS_FILE", tmp_path / "agents.json")
    monkeypatch.setattr(am, "_WORKSPACES", tmp_path / "ws")
    mgr = am.AcpManager()
    ids = {a["id"] for a in mgr.list_agents()}
    assert {"demo", "pi"} <= ids
    # save + delete a custom agent
    saved = mgr.save_agent({"name": "Mine", "command": "foo --bar"})
    assert saved["command"] == ["foo", "--bar"]
    assert any(a["id"] == saved["id"] for a in mgr.list_agents())
    assert mgr.delete_agent(saved["id"]) is True


# ── live client against the bundled mock agent ─────────────────

@pytest.mark.asyncio
async def test_missing_command_raises():
    from src.acp_client import AcpAgentClient, AcpError

    cli = AcpAgentClient(command=["definitely-not-a-real-binary-zzz"])
    with pytest.raises(AcpError):
        await cli.start()


@pytest.mark.asyncio
async def test_client_drives_mock_agent(tmp_path):
    from src.acp_client import AcpAgentClient

    cli = AcpAgentClient(command=[sys.executable, MOCK], cwd=str(tmp_path), permission_mode="allow")
    await cli.start()
    try:
        await cli.initialize()
        assert cli.agent_info.get("name") == "odysseus-mock"
        sid = await cli.new_session(str(tmp_path))
        assert sid

        seen = []

        async def on_update(u):
            seen.append(u.get("sessionUpdate"))

        result = await cli.prompt(sid, [{"type": "text", "text": "ping"}], on_update)
        assert result.get("stopReason") == "end_turn"
        assert "plan" in seen and "agent_message_chunk" in seen
        # the agent wrote+read a file via our sandboxed fs callbacks
        assert (tmp_path / "acp_demo.txt").exists()
        assert "ping" in (tmp_path / "acp_demo.txt").read_text(encoding="utf-8")
    finally:
        await cli.stop()
