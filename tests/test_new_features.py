"""Pure-logic tests for the new workspace/serving/knowledge features."""


def test_prompt_variables_and_render():
    from src import prompt_library as pl
    body = "Hi {{name}}, write in {{lang}} about {{name}}."
    assert pl.variables(body) == ["name", "lang"]
    assert pl.render(body, {"name": "Sam", "lang": "French"}) == "Hi Sam, write in French about Sam."
    # unknown variables are left intact
    assert "{{missing}}" in pl.render("a {{missing}} b", {})


def test_knowledge_chunking():
    from src.knowledge_base import _chunk
    text = "x" * 2500
    chunks = _chunk(text, size=1000, overlap=150)
    assert len(chunks) >= 3
    assert all(len(c) <= 1000 for c in chunks)
    assert _chunk("") == []


def test_serving_presets_have_echo():
    from src import serving_manager
    ids = {p["id"] for p in serving_manager.presets()}
    assert "echo" in ids and "hf" in ids


def test_browser_and_speech_capabilities_shape():
    from src import browser_tool, local_speech
    bc = browser_tool.capabilities()
    assert set(bc) == {"available", "open"}
    sc = local_speech.capabilities()
    assert "stt" in sc and "tts" in sc and "available" in sc["stt"]


def test_mcp_import_has_editor_sources():
    from src import mcp_import
    ids = {s["id"] for s in mcp_import.sources()}
    assert {"claude-code", "codex", "cursor", "windsurf", "vscode"} <= ids
