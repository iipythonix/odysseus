"""A minimal but real ACP agent — for tests and a zero-install demo.

Speaks Agent Client Protocol over stdio (newline-delimited JSON-RPC 2.0):
reads requests from stdin, writes messages to stdout, logs to stderr. It is a
genuine ACP agent (not a stub): it answers initialize/session.new, and on a
prompt it streams a plan + thoughts + message chunks + a tool call, and it
exercises the client's callbacks by requesting permission and doing a
filesystem write+read round-trip inside the session workspace.

Run standalone:  python services/acp/mock_agent.py
"""

import json
import sys
import time


def _send(obj):
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def _log(msg):
    sys.stderr.write(f"[mock-agent] {msg}\n")
    sys.stderr.flush()


_next_id = [1000]


def _read_msg():
    line = sys.stdin.readline()
    if not line:
        return None
    line = line.strip()
    if not line:
        return _read_msg()
    try:
        return json.loads(line)
    except json.JSONDecodeError:
        _log(f"bad json: {line[:120]!r}")
        return _read_msg()


def _call_client(method, params, cancel_state):
    """Send a request to the client and block until its response arrives,
    tolerating an interleaved session/cancel notification."""
    _next_id[0] += 1
    rid = _next_id[0]
    _send({"jsonrpc": "2.0", "id": rid, "method": method, "params": params})
    while True:
        msg = _read_msg()
        if msg is None:
            raise EOFError("client closed")
        if msg.get("method") == "session/cancel":
            cancel_state["cancelled"] = True
            continue
        if msg.get("id") == rid:
            if "error" in msg:
                raise RuntimeError(msg["error"])
            return msg.get("result")


def _text_from_prompt(blocks):
    out = []
    for b in blocks or []:
        if isinstance(b, dict) and b.get("type") == "text":
            out.append(b.get("text", ""))
    return " ".join(out).strip()


def _update(session_id, update):
    _send({"jsonrpc": "2.0", "method": "session/update",
           "params": {"sessionId": session_id, "update": update}})


def _run_turn(session_id, blocks, cancel_state):
    user_text = _text_from_prompt(blocks) or "(no text)"

    _update(session_id, {"sessionUpdate": "plan", "entries": [
        {"content": "Understand the request", "priority": "high", "status": "in_progress"},
        {"content": "Respond", "priority": "medium", "status": "pending"},
    ]})
    _update(session_id, {"sessionUpdate": "agent_thought_chunk",
                         "content": {"type": "text", "text": "Thinking about how to answer…"}})

    # Exercise the client's permission callback.
    perm = _call_client("session/request_permission", {
        "sessionId": session_id,
        "toolCall": {"toolCallId": "tc_write", "title": "Write a scratch file"},
        "options": [
            {"optionId": "allow", "name": "Allow", "kind": "allow_once"},
            {"optionId": "reject", "name": "Reject", "kind": "reject_once"},
        ],
    }, cancel_state)
    allowed = (perm or {}).get("outcome", {}).get("outcome") == "selected"

    note = ""
    if allowed:
        # Round-trip a file through the client's sandboxed fs callbacks.
        try:
            _call_client("fs/write_text_file", {
                "sessionId": session_id, "path": "acp_demo.txt",
                "content": f"echo: {user_text}\n",
            }, cancel_state)
            back = _call_client("fs/read_text_file", {
                "sessionId": session_id, "path": "acp_demo.txt",
            }, cancel_state)
            note = (back or {}).get("content", "").strip()
        except Exception as e:  # noqa: BLE001
            _log(f"fs round-trip failed: {e}")

    _update(session_id, {"sessionUpdate": "tool_call", "toolCallId": "tc_write",
                         "title": "Write scratch file", "kind": "edit", "status": "in_progress"})
    _update(session_id, {"sessionUpdate": "tool_call_update", "toolCallId": "tc_write",
                         "status": "completed",
                         "content": [{"type": "content",
                                      "content": {"type": "text", "text": note or "(skipped)"}}]})

    reply = f"You said: “{user_text}”."
    if note:
        reply += f" I wrote and read back: {note}"
    for chunk in (reply[i:i + 24] for i in range(0, len(reply), 24)):
        if cancel_state.get("cancelled"):
            break
        _update(session_id, {"sessionUpdate": "agent_message_chunk",
                             "content": {"type": "text", "text": chunk}})
        time.sleep(0.05)

    return "cancelled" if cancel_state.get("cancelled") else "end_turn"


def main():
    _log("started")
    sessions = 0
    while True:
        msg = _read_msg()
        if msg is None:
            break
        method = msg.get("method")
        mid = msg.get("id")
        if method == "initialize":
            _send({"jsonrpc": "2.0", "id": mid, "result": {
                "protocolVersion": 1,
                "agentInfo": {"name": "odysseus-mock", "title": "Odysseus Demo Agent", "version": "1.0.0"},
                "agentCapabilities": {"loadSession": False,
                                      "promptCapabilities": {"image": False, "audio": False, "embeddedContext": True}},
                "authMethods": [],
            }})
        elif method == "authenticate":
            _send({"jsonrpc": "2.0", "id": mid, "result": None})
        elif method == "session/new":
            sessions += 1
            _send({"jsonrpc": "2.0", "id": mid, "result": {"sessionId": f"mock-{sessions}"}})
        elif method == "session/prompt":
            params = msg.get("params") or {}
            cancel_state = {"cancelled": False}
            try:
                stop = _run_turn(params.get("sessionId"), params.get("prompt"), cancel_state)
            except EOFError:
                break
            _send({"jsonrpc": "2.0", "id": mid, "result": {"stopReason": stop}})
        elif method == "session/cancel":
            pass  # only relevant mid-turn (handled inside _call_client)
        elif mid is not None:
            _send({"jsonrpc": "2.0", "id": mid,
                   "error": {"code": -32601, "message": f"method not found: {method}"}})
    _log("exiting")


if __name__ == "__main__":
    main()
