"""Knowledge bases — local RAG with citations.

Create named knowledge bases, add text/files, and query them. Chunks are
embedded with the app's existing embedding client (local fastembed by default,
no ChromaDB needed) and searched by cosine similarity in numpy, so it works
fully offline. Query results carry their source for citation.

Layout: data/knowledge/<kb_id>/  meta.json · chunks.jsonl · vecs.npy
"""

from __future__ import annotations

import json
import logging
import os
import time
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional

logger = logging.getLogger(__name__)

_DATA_DIR = Path(os.environ.get("DATA_DIR", "data"))
_KB_DIR = _DATA_DIR / "knowledge"


def _dir(kb_id: str) -> Path:
    return _KB_DIR / kb_id


def _read_meta(kb_id: str) -> Optional[Dict[str, Any]]:
    p = _dir(kb_id) / "meta.json"
    if not p.exists():
        return None
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except Exception:
        return None


def _write_meta(kb_id: str, meta: Dict[str, Any]) -> None:
    from core.atomic_io import atomic_write_json
    atomic_write_json(str(_dir(kb_id) / "meta.json"), meta, indent=2)


def list_kbs(owner: Optional[str]) -> List[Dict[str, Any]]:
    _KB_DIR.mkdir(parents=True, exist_ok=True)
    out = []
    for d in _KB_DIR.iterdir():
        if not d.is_dir():
            continue
        meta = _read_meta(d.name)
        if meta and (owner is None or meta.get("owner") in (owner, None)):
            out.append(meta)
    out.sort(key=lambda m: m.get("created", 0), reverse=True)
    return out


def create_kb(name: str, owner: Optional[str]) -> Dict[str, Any]:
    kb_id = uuid.uuid4().hex[:10]
    _dir(kb_id).mkdir(parents=True, exist_ok=True)
    meta = {"id": kb_id, "name": name or "Untitled", "owner": owner,
            "created": time.time(), "docs": [], "chunk_count": 0}
    _write_meta(kb_id, meta)
    return meta


def delete_kb(kb_id: str, owner: Optional[str]) -> bool:
    meta = _read_meta(kb_id)
    if not meta or (owner is not None and meta.get("owner") not in (owner, None)):
        return False
    import shutil
    shutil.rmtree(_dir(kb_id), ignore_errors=True)
    return True


def _chunk(text: str, size: int = 1000, overlap: int = 150) -> List[str]:
    text = (text or "").strip()
    if not text:
        return []
    chunks, i = [], 0
    while i < len(text):
        chunks.append(text[i:i + size])
        i += size - overlap
    return chunks


def _embed(texts: List[str]):
    import numpy as np
    from src.embeddings import get_embedding_client
    client = get_embedding_client()
    vecs = np.asarray(client.encode(texts), dtype="float32")
    norms = np.linalg.norm(vecs, axis=1, keepdims=True)
    norms[norms == 0] = 1.0
    return vecs / norms  # normalized for cosine via dot product


def add_text(kb_id: str, source: str, text: str) -> Dict[str, Any]:
    import numpy as np
    meta = _read_meta(kb_id)
    if not meta:
        raise ValueError("knowledge base not found")
    chunks = _chunk(text)
    if not chunks:
        return {"added": 0}
    vecs = _embed(chunks)

    vpath = _dir(kb_id) / "vecs.npy"
    if vpath.exists():
        existing = np.load(vpath)
        vecs = np.vstack([existing, vecs])
    np.save(vpath, vecs)

    with open(_dir(kb_id) / "chunks.jsonl", "a", encoding="utf-8") as f:
        for ch in chunks:
            f.write(json.dumps({"source": source, "text": ch}, ensure_ascii=False) + "\n")

    meta.setdefault("docs", [])
    if source not in meta["docs"]:
        meta["docs"].append(source)
    meta["chunk_count"] = int(vecs.shape[0])
    _write_meta(kb_id, meta)
    return {"added": len(chunks), "chunk_count": meta["chunk_count"]}


def add_file(kb_id: str, path: str) -> Dict[str, Any]:
    p = Path(path)
    if not p.exists():
        raise ValueError("file not found")
    name = p.name
    if p.suffix.lower() == ".pdf":
        try:
            from pypdf import PdfReader
            text = "\n".join((pg.extract_text() or "") for pg in PdfReader(str(p)).pages)
        except Exception as e:  # noqa: BLE001
            raise ValueError(f"could not read PDF: {e}")
    else:
        text = p.read_text(encoding="utf-8", errors="replace")
    return add_text(kb_id, name, text)


def query(kb_id: str, q: str, k: int = 5) -> Dict[str, Any]:
    import numpy as np
    meta = _read_meta(kb_id)
    if not meta:
        raise ValueError("knowledge base not found")
    vpath = _dir(kb_id) / "vecs.npy"
    cpath = _dir(kb_id) / "chunks.jsonl"
    if not vpath.exists() or not cpath.exists():
        return {"results": []}
    vecs = np.load(vpath)
    chunks = [json.loads(l) for l in cpath.read_text(encoding="utf-8").splitlines() if l.strip()]
    qv = _embed([q])[0]
    scores = vecs @ qv
    top = np.argsort(scores)[::-1][:k]
    results = [{"source": chunks[i]["source"], "text": chunks[i]["text"],
                "score": round(float(scores[i]), 4)} for i in top if i < len(chunks)]
    return {"results": results}
