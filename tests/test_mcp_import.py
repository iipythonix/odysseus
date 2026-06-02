"""Tests for importing MCP servers from Claude Code / Codex configs."""

import json

import pytest


def _fixtures(tmp_path, monkeypatch):
    import src.mcp_import as mi

    claude = {
        "mcpServers": {
            "fs": {"command": "npx", "args": ["-y", "server-fs", "/tmp"], "env": {}},
            "remote": {"type": "http", "url": "https://mcp.example.com/sse"},
        },
        "projects": {
            "/proj": {"mcpServers": {
                "gh": {"command": "npx", "args": ["-y", "server-gh"], "env": {"TOKEN": 5}}
            }},
        },
    }
    (tmp_path / "claude.json").write_text(json.dumps(claude), encoding="utf-8")
    codex_dir = tmp_path / "codex"
    codex_dir.mkdir()
    (codex_dir / "config.toml").write_text(
        '[mcp_servers.fs]\ncommand="npx"\nargs=["-y","server-fs"]\n'
        '[mcp_servers.codexonly]\ncommand="uvx"\nargs=["x"]\nenv={ K = "v" }\n',
        encoding="utf-8",
    )
    monkeypatch.setattr(mi, "_claude_code_path", lambda: tmp_path / "claude.json")
    monkeypatch.setattr(mi, "_claude_desktop_path", lambda: tmp_path / "none.json")
    monkeypatch.setattr(mi, "_codex_path", lambda: codex_dir / "config.toml")
    # Point the editor sources at non-existent files so the machine's real
    # Cursor/Windsurf/VS Code configs don't leak into the test.
    monkeypatch.setattr(mi, "_cursor_path", lambda: tmp_path / "none-cursor.json")
    monkeypatch.setattr(mi, "_windsurf_path", lambda: tmp_path / "none-windsurf.json")
    monkeypatch.setattr(mi, "_vscode_path", lambda: tmp_path / "none-vscode.json")
    return mi


def test_discover_parses_and_dedupes(tmp_path, monkeypatch):
    mi = _fixtures(tmp_path, monkeypatch)
    servers = {s["name"]: s for s in mi.discover()}
    assert set(servers) == {"fs", "remote", "gh", "codexonly"}
    # stdio normalisation
    assert servers["fs"]["transport"] == "stdio" and servers["fs"]["command"] == "npx"
    # http -> sse remote
    assert servers["remote"]["transport"] == "sse"
    assert servers["remote"]["url"] == "https://mcp.example.com/sse"
    # env values stringified (TOML/JSON may give ints)
    assert servers["gh"]["env"] == {"TOKEN": "5"}
    # fs is in both claude + codex -> deduped, codex recorded in also_in
    assert "codex" in servers["fs"].get("also_in", [])


def test_normalize_rejects_unusable():
    import src.mcp_import as mi
    assert mi._normalize("x", {"foo": "bar"}, "s") is None
    assert mi._normalize("x", "not a dict", "s") is None


@pytest.fixture
def temp_db(tmp_path):
    """Inject a self-contained `core.database` (real sqlalchemy McpServer +
    SessionLocal on a throwaway sqlite). Self-contained on purpose: other suite
    tests leave `core.database` stubbed as a MagicMock in sys.modules, so we
    don't import the app's module — we provide exactly what mcp_import needs and
    restore the original afterward."""
    import sys as _sys
    import types
    from unittest.mock import MagicMock
    # When another test in the same run has stubbed core.database as a MagicMock
    # (see conftest / test_agent_loop), `from core.database import McpServer`
    # resolves to that stub no matter what we put in sys.modules — skip rather
    # than fail or risk the real DB. Runs + passes in isolation / clean order.
    if isinstance(_sys.modules.get("core.database"), MagicMock):
        pytest.skip("core.database is stubbed by another test in this run")
    from sqlalchemy import create_engine, Column, String, Text, Boolean
    from sqlalchemy.orm import declarative_base, sessionmaker

    Base = declarative_base()

    class McpServer(Base):
        __tablename__ = "mcp_servers"
        id = Column(String, primary_key=True)
        name = Column(String, nullable=False)
        transport = Column(String, default="stdio")
        command = Column(String, nullable=True)
        args = Column(Text, nullable=True)
        env = Column(Text, nullable=True)
        url = Column(String, nullable=True)
        is_enabled = Column(Boolean, default=True)

    engine = create_engine(f"sqlite:///{tmp_path/'t.db'}", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=engine)

    mod = types.ModuleType("core.database")
    mod.SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    mod.McpServer = McpServer
    mod.Base = Base

    saved = _sys.modules.get("core.database")
    _sys.modules["core.database"] = mod
    try:
        yield mod
    finally:
        if saved is not None:
            _sys.modules["core.database"] = saved
        else:
            _sys.modules.pop("core.database", None)


@pytest.mark.asyncio
async def test_run_import_inserts_and_dedupes(tmp_path, monkeypatch, temp_db):
    mi = _fixtures(tmp_path, monkeypatch)

    # First import: everything is new.
    s1 = await mi.run_import(mcp_manager=None, connect=False)
    assert set(s1["added"]) == {"fs", "remote", "gh", "codexonly"}
    assert s1["skipped"] == []

    rows = temp_db.SessionLocal().query(temp_db.McpServer).all()
    assert {r.name for r in rows} == {"fs", "remote", "gh", "codexonly"}
    fs = next(r for r in rows if r.name == "fs")
    assert json.loads(fs.args) == ["-y", "server-fs", "/tmp"]

    # Second import: all already present -> skipped (idempotent).
    s2 = await mi.run_import(mcp_manager=None, connect=False)
    assert set(s2["skipped"]) == {"fs", "remote", "gh", "codexonly"}
    assert s2["added"] == []

    # Overwrite updates existing rows.
    s3 = await mi.run_import(mcp_manager=None, overwrite=True, connect=False)
    assert set(s3["updated"]) == {"fs", "remote", "gh", "codexonly"}

    # names filter restricts the set.
    s4 = await mi.run_import(mcp_manager=None, names=["gh"], connect=False)
    assert s4["discovered"] == 1


@pytest.mark.asyncio
async def test_auto_import_gated_by_setting(tmp_path, monkeypatch, temp_db):
    mi = _fixtures(tmp_path, monkeypatch)
    import src.settings as settings

    calls = {"n": 0}
    real = mi.run_import

    async def spy(*a, **k):
        calls["n"] += 1
        return await real(*a, **k)
    monkeypatch.setattr(mi, "run_import", spy)

    monkeypatch.setattr(settings, "get_setting", lambda k, d=None: False)
    await mi.auto_import_on_startup(mcp_manager=None)
    assert calls["n"] == 0  # off -> no import

    monkeypatch.setattr(settings, "get_setting", lambda k, d=None: True)
    await mi.auto_import_on_startup(mcp_manager=None)
    assert calls["n"] == 1  # on -> imports
