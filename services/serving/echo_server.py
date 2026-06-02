"""A zero-dependency OpenAI-compatible echo model server.

Used as a built-in "test model" and to verify the serve -> register -> chat loop
without GPU/torch. Speaks just enough of the OpenAI API: GET /v1/models and
POST /v1/chat/completions (stream and non-stream). It echoes the last user
message, so it's a deterministic stand-in for a real served model.

    python echo_server.py --port 8123 --model echo
"""

import argparse
import json
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

MODEL = "echo"


def _last_user(messages):
    for m in reversed(messages or []):
        if m.get("role") == "user":
            c = m.get("content")
            if isinstance(c, list):  # vision-style content blocks
                c = " ".join(b.get("text", "") for b in c if isinstance(b, dict))
            return c or ""
    return ""


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):  # quiet
        pass

    def _json(self, code, obj):
        body = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.rstrip("/").endswith("/v1/models"):
            self._json(200, {"object": "list", "data": [{"id": MODEL, "object": "model"}]})
        else:
            self._json(200, {"status": "ok", "model": MODEL})

    def do_POST(self):
        length = int(self.headers.get("Content-Length", 0) or 0)
        raw = self.rfile.read(length) if length else b"{}"
        try:
            req = json.loads(raw or b"{}")
        except Exception:
            req = {}
        reply = f"[{MODEL}] You said: {_last_user(req.get('messages'))}".strip()
        created = int(time.time())
        if req.get("stream"):
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.end_headers()
            for i, word in enumerate(reply.split(" ")):
                chunk = {
                    "id": "echo", "object": "chat.completion.chunk", "created": created,
                    "model": MODEL,
                    "choices": [{"index": 0, "delta": {"content": (" " if i else "") + word}}],
                }
                self.wfile.write(f"data: {json.dumps(chunk)}\n\n".encode())
                self.wfile.flush()
            done = {"id": "echo", "object": "chat.completion.chunk", "created": created,
                    "model": MODEL, "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]}
            self.wfile.write(f"data: {json.dumps(done)}\n\n".encode())
            self.wfile.write(b"data: [DONE]\n\n")
            self.wfile.flush()
        else:
            self._json(200, {
                "id": "echo", "object": "chat.completion", "created": created, "model": MODEL,
                "choices": [{"index": 0, "message": {"role": "assistant", "content": reply},
                             "finish_reason": "stop"}],
                "usage": {"prompt_tokens": 0, "completion_tokens": len(reply.split()), "total_tokens": 0},
            })


def main():
    global MODEL
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8123)
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--model", default="echo")
    args = ap.parse_args()
    MODEL = args.model
    srv = ThreadingHTTPServer((args.host, args.port), Handler)
    print(f"echo model server on http://{args.host}:{args.port} (model={MODEL})", flush=True)
    srv.serve_forever()


if __name__ == "__main__":
    main()
