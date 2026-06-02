"""Local, offline speech — STT via faster-whisper, TTS via pyttsx3.

A self-contained local option independent of the cloud STT/TTS providers, so
voice works with no API keys. Both engines are optional and lazily loaded; the
capabilities probe reports what's installed and calls raise a clear "install"
error otherwise.

    pip install faster-whisper    # STT
    pip install pyttsx3           # TTS (uses the OS voice; SAPI5 on Windows)
"""

from __future__ import annotations

import importlib.util
import logging
import os
import tempfile
from typing import Any, Dict, Optional

logger = logging.getLogger(__name__)

_whisper = {"model": None, "size": None}


def _has(mod: str) -> bool:
    try:
        return importlib.util.find_spec(mod) is not None
    except Exception:
        return False


def capabilities() -> Dict[str, Any]:
    return {
        "stt": {"available": _has("faster_whisper"), "engine": "faster-whisper"},
        "tts": {"available": _has("pyttsx3"), "engine": "pyttsx3"},
    }


def transcribe(audio_bytes: bytes, suffix: str = ".webm", model_size: str = "base") -> str:
    if not _has("faster_whisper"):
        raise RuntimeError("faster-whisper not installed — run: pip install faster-whisper")
    from faster_whisper import WhisperModel
    if _whisper["model"] is None or _whisper["size"] != model_size:
        _whisper["model"] = WhisperModel(model_size, device="auto", compute_type="int8")
        _whisper["size"] = model_size
    tmp = tempfile.NamedTemporaryFile(suffix=suffix, delete=False)
    try:
        tmp.write(audio_bytes)
        tmp.close()
        segments, _info = _whisper["model"].transcribe(tmp.name)
        return "".join(s.text for s in segments).strip()
    finally:
        try:
            os.unlink(tmp.name)
        except Exception:
            pass


def synthesize(text: str) -> bytes:
    if not _has("pyttsx3"):
        raise RuntimeError("pyttsx3 not installed — run: pip install pyttsx3")
    import pyttsx3
    tmp = tempfile.NamedTemporaryFile(suffix=".wav", delete=False)
    tmp.close()
    try:
        engine = pyttsx3.init()
        engine.save_to_file(text, tmp.name)
        engine.runAndWait()
        with open(tmp.name, "rb") as f:
            return f.read()
    finally:
        try:
            os.unlink(tmp.name)
        except Exception:
            pass
