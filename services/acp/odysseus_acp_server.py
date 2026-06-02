"""Odysseus as an ACP *agent* (server side).

Lets an ACP client (Zed, JetBrains, or Odysseus's own ACP console) drive
Odysseus. Speaks Agent Client Protocol over stdio (newline-delimited JSON-RPC)
and, on each prompt, calls an OpenAI-compatible chat endpoint and streams the
reply back as `agent_message_chunk` updates.

Point it at any model with env:
    ODYSSEUS_LLM_URL    base URL incl. /v1  (default http://127.0.0.1:7000/... not used)
    ODYSSEUS_LLM_MODEL  model id
    ODYSSEUS_LLM_KEY    optional bearer key

Run:  python services/acp/odysseus_acp_server.py
"""

import json
import os
import sys

LLM_URL = (os.environ.get("ODYSSEUS_LLM_URL") or "").rstrip("/")
LLM_MODEL = os.environ.get("ODYSSEUS_LLM_MODEL") or "odysseus"
LLM_KEY = os.environ.get("ODYSSEUS_LLM_KEY") or ""


def _send(obj):
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def _log(msg):
    sys.stderr.write(f"[odysseus-acp] {msg}\n")
    sys.stderr.flush()


def _read():
    line = sys.stdin.readline()
    if not line:
        return None
    line = line.strip()
    return json.loads(line) if line else _read()


def _text_from_prompt(blocks):
    return " ".join(b.get("text", "") for b in (blocks or [])
                    if isinstance(b, dict) and b.get("type") == "text").strip()


def _update(sid, update):
    _send({"jsonrpc": "2.0", "method": "session/update",
           "params": {"sessionId": sid, "update": update}})


def _complete(user_text):
    """Call the configured OpenAI-compatible endpoint; yield text chunks."""
    if not LLM_URL:
        yield f"(no ODYSSEUS_LLM_URL configured) You said: {user_text}"
        return
    try:
        import httpx
        headers = {"Content-Type": "application/json"}
        if LLM_KEY:
            headers["Authorization"] = f"Bearer {LLM_KEY}"
        with httpx.Client(timeout=120) as c:
            r = c.post(f"{LLM_URL}/chat/completions", headers=headers,
                       json={"model": LLM_MODEL,
                             "messages": [{"role": "user", "content": user_text}]})
            r.raise_for_status()
            yield r.json()["choices"][0]["message"]["content"]
    except Exception as e:  # noqa: BLE001
        yield f"(LLM error: {e})"


def _run_turn(sid, blocks):
    user = _text_from_prompt(blocks) or "(empty)"
    for text in _complete(user):
        for chunk in (text[i:i + 40] for i in range(0, len(text), 40)):
            _update(sid, {"sessionUpdate": "agent_message_chunk",
                          "content": {"type": "text", "text": chunk}})
    return "end_turn"


def main():
    _log(f"started (model={LLM_MODEL}, url={LLM_URL or 'none'})")
    n = 0
    while True:
        msg = _read()
        if msg is None:
            break
        method, mid = msg.get("method"), msg.get("id")
        if method == "initialize":
            _send({"jsonrpc": "2.0", "id": mid, "result": {
                "protocolVersion": 1,
                "agentInfo": {"name": "odysseus", "title": "Odysseus", "version": "1.0.0"},
                "agentCapabilities": {"loadSession": False, "promptCapabilities": {"embeddedContext": True}},
                "authMethods": [],
            }})
        elif method == "session/new":
            n += 1
            _send({"jsonrpc": "2.0", "id": mid, "result": {"sessionId": f"ody-{n}"}})
        elif method == "session/prompt":
            p = msg.get("params") or {}
            stop = _run_turn(p.get("sessionId"), p.get("prompt"))
            _send({"jsonrpc": "2.0", "id": mid, "result": {"stopReason": stop}})
        elif method == "session/cancel":
            pass
        elif mid is not None:
            _send({"jsonrpc": "2.0", "id": mid,
                   "error": {"code": -32601, "message": f"method not found: {method}"}})
    _log("exiting")


if __name__ == "__main__":
    main()
