"""Training / distillation runner (executed as a detached subprocess).

    python runner.py <config.json>

Modes:
  finetune  -- LoRA / QLoRA supervised fine-tuning on a chat JSONL dataset.
  distill   -- knowledge distillation: a teacher model you already serve (any
               OpenAI-compatible endpoint) answers a set of prompts; the student
               is then fine-tuned on those answers. The data-gen step needs only
               httpx; the fine-tune step needs the ML stack like `finetune`.

A `dry_run: true` config validates everything and simulates training WITHOUT
importing torch — used by tests and by the UI's "dry run" button so the whole
job pipeline can be exercised on a machine with no GPU or ML stack installed.

Progress is printed to stdout (captured to the job log). The final outcome is a
single line:  :::RESULT:::{...json...}
"""

import json
import os
import sys
import time
import traceback

ML_DEPS = ["torch", "transformers", "peft", "trl", "datasets", "accelerate"]


def log(msg: str) -> None:
    print(f"[{time.strftime('%H:%M:%S')}] {msg}", flush=True)


def emit_result(**fields) -> None:
    print(":::RESULT:::" + json.dumps(fields), flush=True)


def _missing_ml_deps() -> list:
    import importlib.util

    return [d for d in ML_DEPS if importlib.util.find_spec(d) is None]


# ----------------------------------------------------------------------------
# Dataset loading / normalisation
# ----------------------------------------------------------------------------

def _read_jsonl(path: str) -> list:
    rows = []
    with open(path, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                rows.append(json.loads(line))
            except json.JSONDecodeError:
                # tolerate a plain-text prompt line
                rows.append({"prompt": line})
    return rows


def _to_messages(row: dict) -> list:
    """Normalise a dataset row to a list of chat messages."""
    if isinstance(row.get("messages"), list) and row["messages"]:
        return row["messages"]
    if row.get("prompt") is not None:
        msgs = []
        if row.get("system"):
            msgs.append({"role": "system", "content": str(row["system"])})
        msgs.append({"role": "user", "content": str(row["prompt"])})
        if row.get("completion") is not None or row.get("response") is not None:
            msgs.append({"role": "assistant",
                         "content": str(row.get("completion", row.get("response", "")))})
        return msgs
    if row.get("text") is not None:
        return [{"role": "user", "content": str(row["text"])}]
    return []


def _format_example(row: dict, tokenizer) -> str:
    msgs = _to_messages(row)
    if not msgs:
        return ""
    try:
        if getattr(tokenizer, "chat_template", None):
            return tokenizer.apply_chat_template(msgs, tokenize=False,
                                                 add_generation_prompt=False)
    except Exception:
        pass
    # Fallback plain format when no chat template is available.
    parts = []
    for m in msgs:
        parts.append(f"{m.get('role', 'user').capitalize()}: {m.get('content', '')}")
    return "\n".join(parts)


# ----------------------------------------------------------------------------
# Distillation: teacher generates a dataset via an OpenAI-compatible endpoint
# ----------------------------------------------------------------------------

def generate_distillation_dataset(cfg: dict) -> str:
    import httpx

    d = cfg.get("distill", {})
    endpoint = (d.get("teacher_endpoint") or "").rstrip("/")
    model = d.get("teacher_model") or ""
    api_key = d.get("teacher_api_key") or ""
    if not endpoint or not model:
        raise ValueError("distill mode needs distill.teacher_endpoint and distill.teacher_model")

    prompts_path = d.get("prompts_path") or cfg.get("dataset_path")
    if not prompts_path or not os.path.exists(prompts_path):
        raise ValueError("distill mode needs a prompts file (prompts_path)")
    rows = _read_jsonl(prompts_path)
    prompts = []
    for r in rows:
        if r.get("prompt") is not None:
            prompts.append(str(r["prompt"]))
        elif isinstance(r.get("messages"), list):
            # use the last user message as the prompt
            users = [m["content"] for m in r["messages"] if m.get("role") == "user"]
            if users:
                prompts.append(str(users[-1]))
        elif r.get("text") is not None:
            prompts.append(str(r["text"]))
    limit = int(d.get("num_samples", 0) or 0)
    if limit:
        prompts = prompts[:limit]
    if not prompts:
        raise ValueError("no usable prompts found for distillation")

    out_path = os.path.join(cfg["workdir"], "dataset.jsonl")
    temperature = float(d.get("temperature", 0.7))
    max_tokens = int(d.get("max_tokens", 512))
    sys_prompt = d.get("system_prompt") or ""
    headers = {"Content-Type": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"

    log(f"distill: querying teacher '{model}' at {endpoint} for {len(prompts)} samples")
    written = 0
    with open(out_path, "w", encoding="utf-8") as out:
        with httpx.Client(timeout=120) as client:
            for i, prompt in enumerate(prompts, 1):
                messages = []
                if sys_prompt:
                    messages.append({"role": "system", "content": sys_prompt})
                messages.append({"role": "user", "content": prompt})
                try:
                    resp = client.post(
                        f"{endpoint}/chat/completions",
                        headers=headers,
                        json={"model": model, "messages": messages,
                              "temperature": temperature, "max_tokens": max_tokens},
                    )
                    resp.raise_for_status()
                    answer = resp.json()["choices"][0]["message"]["content"]
                except Exception as e:  # noqa: BLE001
                    log(f"  sample {i}: teacher error ({e}); skipping")
                    continue
                rec = {"messages": [{"role": "user", "content": prompt},
                                    {"role": "assistant", "content": answer}]}
                if sys_prompt:
                    rec["messages"].insert(0, {"role": "system", "content": sys_prompt})
                out.write(json.dumps(rec, ensure_ascii=False) + "\n")
                written += 1
                if i % 10 == 0 or i == len(prompts):
                    log(f"  generated {written}/{len(prompts)}")
    if not written:
        raise RuntimeError("teacher produced no samples — check the endpoint/model")
    log(f"distill: wrote {written} teacher samples -> {out_path}")
    return out_path


# ----------------------------------------------------------------------------
# Fine-tuning (LoRA / QLoRA SFT)
# ----------------------------------------------------------------------------

def run_finetune(cfg: dict, dataset_path: str) -> dict:
    import torch  # noqa: F401
    from datasets import Dataset
    from transformers import AutoModelForCausalLM, AutoTokenizer, TrainerCallback
    from peft import LoraConfig

    hp = cfg.get("hyperparams", {})
    base_model = cfg["base_model"]
    quant = (hp.get("quantization") or "none").lower()

    log(f"loading tokenizer + model: {base_model}")
    tokenizer = AutoTokenizer.from_pretrained(base_model, use_fast=True)
    if tokenizer.pad_token is None:
        tokenizer.pad_token = tokenizer.eos_token

    cuda = torch.cuda.is_available()
    model_kwargs = {}
    if quant in ("4bit", "8bit") and cuda:
        try:
            from transformers import BitsAndBytesConfig

            if quant == "4bit":
                model_kwargs["quantization_config"] = BitsAndBytesConfig(
                    load_in_4bit=True,
                    bnb_4bit_quant_type="nf4",
                    bnb_4bit_compute_dtype=torch.float16,
                    bnb_4bit_use_double_quant=True,
                )
            else:
                model_kwargs["quantization_config"] = BitsAndBytesConfig(load_in_8bit=True)
            log(f"using {quant} quantization (bitsandbytes)")
        except Exception as e:  # noqa: BLE001
            log(f"quantization unavailable ({e}); loading in full precision")
            quant = "none"
    if cuda:
        model_kwargs["device_map"] = "auto"
        model_kwargs.setdefault("torch_dtype", torch.float16)
    else:
        log("WARNING: no CUDA GPU detected — training on CPU will be very slow")

    model = AutoModelForCausalLM.from_pretrained(base_model, **model_kwargs)

    if quant in ("4bit", "8bit") and cuda:
        from peft import prepare_model_for_kbit_training

        model = prepare_model_for_kbit_training(model)

    lora = LoraConfig(
        r=int(hp.get("lora_r", 16)),
        lora_alpha=int(hp.get("lora_alpha", 32)),
        lora_dropout=float(hp.get("lora_dropout", 0.05)),
        bias="none",
        task_type="CAUSAL_LM",
        target_modules=hp.get("target_modules") or "all-linear",
    )

    # Build the text dataset.
    rows = _read_jsonl(dataset_path)
    texts = [t for t in (_format_example(r, tokenizer) for r in rows) if t]
    if not texts:
        raise ValueError("dataset produced no training text")
    log(f"dataset: {len(texts)} examples")
    ds = Dataset.from_dict({"text": texts})

    output_dir = cfg["output_dir"]
    steps_seen = {"n": 0}

    class _ProgressCb(TrainerCallback):
        def on_log(self, args, state, control, logs=None, **kw):
            if logs and "loss" in logs:
                steps_seen["n"] = int(state.global_step)
                log(f"  step {state.global_step}/{state.max_steps} "
                    f"loss={logs['loss']:.4f}")

    # TRL's SFT API differs across versions; try the modern config path first.
    from trl import SFTTrainer

    trainer_kwargs = dict(
        model=model,
        train_dataset=ds,
        peft_config=lora,
    )
    try:
        from trl import SFTConfig

        sft_cfg = SFTConfig(
            output_dir=output_dir,
            num_train_epochs=float(hp.get("epochs", 3)),
            per_device_train_batch_size=int(hp.get("batch_size", 1)),
            gradient_accumulation_steps=int(hp.get("grad_accum", 8)),
            learning_rate=float(hp.get("learning_rate", 2e-4)),
            max_seq_length=int(hp.get("max_seq_len", 1024)),
            logging_steps=int(hp.get("logging_steps", 5)),
            save_strategy="no",
            report_to=[],
            dataset_text_field="text",
            fp16=cuda,
        )
        trainer = SFTTrainer(args=sft_cfg, processing_class=tokenizer,
                             callbacks=[_ProgressCb()], **trainer_kwargs)
    except Exception as e:  # noqa: BLE001 — fall back to older TRL signature
        log(f"using legacy TRL SFT signature ({e})")
        from transformers import TrainingArguments

        args = TrainingArguments(
            output_dir=output_dir,
            num_train_epochs=float(hp.get("epochs", 3)),
            per_device_train_batch_size=int(hp.get("batch_size", 1)),
            gradient_accumulation_steps=int(hp.get("grad_accum", 8)),
            learning_rate=float(hp.get("learning_rate", 2e-4)),
            logging_steps=int(hp.get("logging_steps", 5)),
            save_strategy="no",
            report_to=[],
            fp16=cuda,
        )
        trainer = SFTTrainer(args=args, tokenizer=tokenizer,
                             dataset_text_field="text",
                             max_seq_length=int(hp.get("max_seq_len", 1024)),
                             callbacks=[_ProgressCb()], **trainer_kwargs)

    log("training started")
    trainer.train()
    log("training finished — saving adapter")
    trainer.save_model(output_dir)
    tokenizer.save_pretrained(output_dir)

    merged = False
    if hp.get("merge_adapter"):
        try:
            log("merging LoRA adapter into base weights")
            merged_dir = os.path.join(output_dir, "merged")
            merged_model = trainer.model.merge_and_unload()
            merged_model.save_pretrained(merged_dir)
            tokenizer.save_pretrained(merged_dir)
            merged = True
        except Exception as e:  # noqa: BLE001
            log(f"merge failed ({e}) — adapter saved un-merged")

    pushed = None
    if hp.get("push_to_hub") and hp.get("hub_repo_id"):
        repo = hp["hub_repo_id"]
        token = os.environ.get("HF_TOKEN") or os.environ.get("HUGGING_FACE_HUB_TOKEN") or None
        try:
            log(f"pushing to HuggingFace Hub: {repo}")
            trainer.model.push_to_hub(repo, token=token)
            tokenizer.push_to_hub(repo, token=token)
            pushed = repo
            log(f"pushed to https://huggingface.co/{repo}")
        except Exception as e:  # noqa: BLE001
            log(f"push_to_hub failed: {e}")

    return {"output_dir": output_dir, "steps": steps_seen["n"],
            "examples": len(texts), "merged": merged, "pushed": pushed}


# ----------------------------------------------------------------------------
# Dry run (no ML stack required)
# ----------------------------------------------------------------------------

def run_dry(cfg: dict) -> dict:
    mode = cfg.get("mode", "finetune")
    log(f"DRY RUN ({mode}) — validating config, no model will be loaded")
    if not cfg.get("base_model"):
        raise ValueError("base_model is required")
    if mode == "distill":
        d = cfg.get("distill", {})
        if not d.get("teacher_endpoint") or not d.get("teacher_model"):
            raise ValueError("distill requires teacher_endpoint + teacher_model")
        prompts_path = d.get("prompts_path") or cfg.get("dataset_path")
        n = len(_read_jsonl(prompts_path)) if prompts_path and os.path.exists(prompts_path) else 0
        log(f"would query teacher '{d['teacher_model']}' for up to "
            f"{d.get('num_samples') or n or '?'} samples")
    else:
        ds = cfg.get("dataset_path")
        n = len(_read_jsonl(ds)) if ds and os.path.exists(ds) else 0
        log(f"dataset: {n} examples")
    missing = _missing_ml_deps()
    if missing:
        log(f"note: real runs need these (not installed): {', '.join(missing)}")
    # Simulate a few training steps so the UI/log/stream path is exercised.
    total = 5
    for i in range(1, total + 1):
        time.sleep(0.4)
        log(f"  step {i}/{total} loss={(2.0 / i):.4f}")
    out = cfg.get("output_dir", "")
    try:
        os.makedirs(out, exist_ok=True)
        with open(os.path.join(out, "DRY_RUN.txt"), "w", encoding="utf-8") as f:
            f.write("dry run — no weights were trained\n")
    except Exception:
        pass
    return {"output_dir": out, "steps": total, "dry_run": True}


# ----------------------------------------------------------------------------
# Entry point
# ----------------------------------------------------------------------------

def main() -> int:
    if len(sys.argv) < 2:
        print("usage: runner.py <config.json>", file=sys.stderr)
        return 2
    with open(sys.argv[1], "r", encoding="utf-8") as f:
        cfg = json.load(f)

    mode = cfg.get("mode", "finetune")
    log(f"job {cfg.get('job_id', '?')} starting ({mode}, dry_run={bool(cfg.get('dry_run'))})")
    started = time.time()
    try:
        if cfg.get("dry_run"):
            result = run_dry(cfg)
        else:
            missing = _missing_ml_deps()
            if missing:
                log("ERROR: the training stack is not installed.")
                log("Install it in this environment, e.g.:")
                log("  pip install " + " ".join(d for d in ML_DEPS if d != "torch"))
                log("  # plus a torch build for your hardware: https://pytorch.org/get-started/locally/")
                log(f"missing: {', '.join(missing)}")
                emit_result(ok=False, error="ml_stack_missing", missing=missing)
                return 3
            if mode == "distill":
                dataset_path = generate_distillation_dataset(cfg)
            else:
                dataset_path = cfg.get("dataset_path")
                if not dataset_path or not os.path.exists(dataset_path):
                    raise ValueError("finetune requires an existing dataset_path")
            result = run_finetune(cfg, dataset_path)
        result["elapsed_s"] = round(time.time() - started, 1)
        log(f"DONE in {result['elapsed_s']}s")
        emit_result(ok=True, **result)
        return 0
    except Exception as e:  # noqa: BLE001
        log("ERROR: " + str(e))
        log(traceback.format_exc())
        emit_result(ok=False, error=str(e))
        return 1


if __name__ == "__main__":
    sys.exit(main())
