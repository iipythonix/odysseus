"""Local model training & distillation.

A self-contained subsystem for fine-tuning (LoRA/QLoRA SFT) and knowledge
distillation on the local machine. Jobs run as detached subprocesses (no
tmux/bash — works on Windows too) and stream their logs back to the UI.

The heavy ML stack (torch/transformers/peft/trl/datasets) is an OPTIONAL
dependency: the subsystem imports cleanly without it and reports what's
missing via the capabilities endpoint. A `dry_run` mode validates a config
and simulates training without any of that stack, so the whole pipeline is
testable on a machine with no GPU.
"""
