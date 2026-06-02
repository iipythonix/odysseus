"""Tests for HuggingFace training integration (row mapping + encrypted token)."""


def test_map_hf_row_formats():
    from services.training.hf import map_hf_row

    # chat messages
    assert map_hf_row({"messages": [{"role": "user", "content": "hi"}]})["messages"]
    # ShareGPT conversations
    r = map_hf_row({"conversations": [{"from": "human", "value": "q"}, {"from": "gpt", "value": "a"}]})
    assert r["messages"][0]["role"] == "user" and r["messages"][1]["role"] == "assistant"
    # Alpaca instruction/input/output
    r = map_hf_row({"instruction": "do x", "input": "ctx", "output": "done"})
    assert r["prompt"].startswith("do x") and "ctx" in r["prompt"] and r["completion"] == "done"
    # prompt/completion
    assert map_hf_row({"prompt": "p", "completion": "c"}) == {"prompt": "p", "completion": "c"}
    # question/answer
    assert map_hf_row({"question": "q", "answer": "a"}) == {"prompt": "q", "completion": "a"}
    # plain text
    assert map_hf_row({"text": "t"}) == {"text": "t"}
    # unmappable
    assert map_hf_row({"foo": "bar"}) is None


def test_token_roundtrip(monkeypatch):
    from src import secret_storage
    import services.training.hf as hf

    enc = secret_storage.encrypt("hf_secret123")
    assert secret_storage.is_encrypted(enc)
    monkeypatch.setattr("src.settings.get_setting", lambda k, d=None: enc if k == "hf_token" else d)
    assert hf.get_hf_token() == "hf_secret123"
    assert hf.has_token() is True
    assert hf.token_env() == {"HF_TOKEN": "hf_secret123", "HUGGING_FACE_HUB_TOKEN": "hf_secret123"}


def test_token_env_empty(monkeypatch):
    import services.training.hf as hf

    monkeypatch.setattr("src.settings.get_setting", lambda k, d=None: "")
    monkeypatch.delenv("HF_TOKEN", raising=False)
    monkeypatch.delenv("HUGGING_FACE_HUB_TOKEN", raising=False)
    assert hf.token_env() == {}
    assert hf.has_token() is False
