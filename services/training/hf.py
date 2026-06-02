"""HuggingFace Hub integration for training: token storage, dataset loading.

- Token is stored encrypted (Fernet via src.secret_storage) in settings under
  `hf_token`, decrypted only when injected into training/serving subprocesses
  (HF_TOKEN) or used to read gated datasets.
- `from_hf_hub` pulls a dataset from the Hub by id and normalises common formats
  (chat messages, ShareGPT conversations, Alpaca instruction/output, prompt/
  completion, question/answer, plain text) into our JSONL shape.
"""

from __future__ import annotations

import importlib.util
import os
from typing import Any, Dict, Optional


# ---------------------------------------------------------------- token
def get_hf_token() -> str:
    """The configured HF token (decrypted), else the ambient env token."""
    try:
        from src.settings import get_setting
        from src import secret_storage
        v = get_setting("hf_token", "") or ""
        if v:
            return secret_storage.decrypt(v) if secret_storage.is_encrypted(v) else v
    except Exception:
        pass
    return os.environ.get("HF_TOKEN", "") or os.environ.get("HUGGING_FACE_HUB_TOKEN", "")


def set_hf_token(token: str) -> None:
    from src.settings import load_settings, save_settings
    from src import secret_storage
    s = load_settings()
    s["hf_token"] = secret_storage.encrypt(token) if token else ""
    save_settings(s)


def has_token() -> bool:
    return bool(get_hf_token())


def token_env() -> Dict[str, str]:
    """Env mapping to inject HF auth into a training/serving subprocess."""
    t = get_hf_token()
    return {"HF_TOKEN": t, "HUGGING_FACE_HUB_TOKEN": t} if t else {}


# ---------------------------------------------------------------- datasets
def map_hf_row(row: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """Normalise one HF dataset row to our format, or None if unmappable."""
    if isinstance(row.get("messages"), list) and row["messages"]:
        return {"messages": row["messages"]}

    conv = row.get("conversations") or row.get("conversation")
    if isinstance(conv, list) and conv:
        role_map = {"human": "user", "user": "user", "gpt": "assistant",
                    "assistant": "assistant", "system": "system", "bot": "assistant"}
        msgs = []
        for t in conv:
            if isinstance(t, dict):
                role = role_map.get(str(t.get("from") or t.get("role") or "").lower(), "user")
                msgs.append({"role": role, "content": str(t.get("value") or t.get("content") or "")})
        if msgs:
            return {"messages": msgs}

    if row.get("instruction") is not None and (row.get("output") is not None or row.get("response") is not None):
        instr = str(row["instruction"])
        inp = row.get("input")
        prompt = f"{instr}\n\n{inp}" if inp else instr
        return {"prompt": prompt, "completion": str(row.get("output", row.get("response", "")))}

    if row.get("prompt") is not None:
        rec: Dict[str, Any] = {"prompt": str(row["prompt"])}
        comp = row.get("completion", row.get("response", row.get("answer")))
        if comp is not None:
            rec["completion"] = str(comp)
        return rec

    if row.get("question") is not None and row.get("answer") is not None:
        return {"prompt": str(row["question"]), "completion": str(row["answer"])}

    if row.get("text") is not None:
        return {"text": str(row["text"])}

    return None


def from_hf_hub(repo_id: str, split: str = "train", name: str = "",
                config: Optional[str] = None, max_rows: int = 0) -> Dict[str, Any]:
    """Download a HF Hub dataset and save it as a local training dataset."""
    if importlib.util.find_spec("datasets") is None:
        raise RuntimeError("the `datasets` package is not installed — run: pip install datasets")
    from datasets import load_dataset

    token = get_hf_token() or None
    ds = load_dataset(repo_id, config, split=split, token=token, streaming=bool(max_rows))
    rows = []
    cols: list = []
    for i, row in enumerate(ds):
        if max_rows and i >= max_rows:
            break
        row = dict(row)
        if not cols:
            cols = list(row.keys())
        rec = map_hf_row(row)
        if rec:
            rows.append(rec)
    if not rows:
        raise RuntimeError("could not map any rows — unrecognised columns: " + ", ".join(cols[:12]))

    from services.training import dataset as td
    info = td.save_dataset(name or repo_id.replace("/", "_"), rows)
    info["ok"] = True
    info["source"] = f"hf:{repo_id}:{split}"
    return info
