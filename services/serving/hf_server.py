"""Minimal OpenAI-compatible server for a HF model (+ optional LoRA adapter).

Serves GET /v1/models and POST /v1/chat/completions backed by transformers
generation, so a model you fine-tuned/distilled locally is immediately usable in
the app's chat. The ML stack is loaded lazily; if it's missing the server prints
a clear message and exits 3.

    python hf_server.py --port 8124 --model Qwen/Qwen2.5-0.5B-Instruct [--adapter <dir>]
"""

import argparse
import json
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

_STATE = {"model": None, "tokenizer": None, "name": "local", "lock": None}


def _load(model_id, adapter):
    import importlib.util
    missing = [d for d in ("torch", "transformers") if importlib.util.find_spec(d) is None]
    if adapter and importlib.util.find_spec("peft") is None:
        missing.append("peft")
    if missing:
        print("ERROR: serving needs: " + ", ".join(missing), flush=True)
        print("Install torch (pytorch.org) + transformers/peft, then retry.", flush=True)
        sys.exit(3)
    import threading
    import torch
    from transformers import AutoModelForCausalLM, AutoTokenizer

    print(f"loading {model_id}" + (f" + adapter {adapter}" if adapter else ""), flush=True)
    tok = AutoTokenizer.from_pretrained(model_id, use_fast=True)
    if tok.pad_token is None:
        tok.pad_token = tok.eos_token
    kw = {}
    if torch.cuda.is_available():
        kw = {"device_map": "auto", "torch_dtype": torch.float16}
    model = AutoModelForCausalLM.from_pretrained(model_id, **kw)
    if adapter:
        from peft import PeftModel
        model = PeftModel.from_pretrained(model, adapter)
    model.eval()
    _STATE.update(model=model, tokenizer=tok, lock=threading.Lock())
    print("model ready", flush=True)


def _generate(messages, max_tokens, temperature):
    import torch
    tok, model = _STATE["tokenizer"], _STATE["model"]
    if getattr(tok, "chat_template", None):
        prompt = tok.apply_chat_template(messages, tokenize=False, add_generation_prompt=True)
    else:
        prompt = "\n".join(f"{m.get('role')}: {m.get('content')}" for m in messages) + "\nassistant:"
    inputs = tok(prompt, return_tensors="pt").to(model.device)
    with _STATE["lock"], torch.no_grad():
        out = model.generate(**inputs, max_new_tokens=int(max_tokens or 256),
                             do_sample=temperature and temperature > 0,
                             temperature=float(temperature or 1.0),
                             pad_token_id=tok.pad_token_id)
    text = tok.decode(out[0][inputs["input_ids"].shape[1]:], skip_special_tokens=True)
    return text.strip()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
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
            self._json(200, {"object": "list", "data": [{"id": _STATE["name"], "object": "model"}]})
        else:
            self._json(200, {"status": "ok"})

    def do_POST(self):
        n = int(self.headers.get("Content-Length", 0) or 0)
        try:
            req = json.loads(self.rfile.read(n) or b"{}")
        except Exception:
            req = {}
        try:
            text = _generate(req.get("messages") or [], req.get("max_tokens"), req.get("temperature"))
        except Exception as e:  # noqa: BLE001
            self._json(500, {"error": str(e)})
            return
        self._json(200, {
            "id": "hf", "object": "chat.completion", "created": int(time.time()), "model": _STATE["name"],
            "choices": [{"index": 0, "message": {"role": "assistant", "content": text}, "finish_reason": "stop"}],
        })


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8124)
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--model", required=True)
    ap.add_argument("--adapter", default=None)
    ap.add_argument("--name", default=None)
    args = ap.parse_args()
    _STATE["name"] = args.name or (args.adapter and "finetuned") or args.model
    _load(args.model, args.adapter)
    srv = ThreadingHTTPServer((args.host, args.port), Handler)
    print(f"hf model server on http://{args.host}:{args.port}", flush=True)
    srv.serve_forever()


if __name__ == "__main__":
    main()
