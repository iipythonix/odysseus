"""Side-by-side evaluation of two OpenAI-compatible endpoints.

Runs a set of prompts through endpoint A (e.g. your fine-tuned/distilled model)
and endpoint B (e.g. the teacher/base), optionally asking a judge model to pick
the better answer, and returns a win-rate. Used to check whether a distillation
actually produced a useful student.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional


async def _complete(client, ep: Dict[str, Any], prompt: str) -> str:
    headers = {"Content-Type": "application/json"}
    if ep.get("key"):
        headers["Authorization"] = f"Bearer {ep['key']}"
    r = await client.post(
        f"{ep['url'].rstrip('/')}/chat/completions",
        headers=headers,
        json={"model": ep.get("model", ""), "messages": [{"role": "user", "content": prompt}]},
    )
    r.raise_for_status()
    return r.json()["choices"][0]["message"]["content"]


async def run_eval(prompts: List[str], a: Dict[str, Any], b: Dict[str, Any],
                   judge: Optional[Dict[str, Any]] = None, max_n: int = 20) -> Dict[str, Any]:
    import httpx

    results: List[Dict[str, Any]] = []
    tally = {"a": 0, "b": 0, "tie": 0}
    errors: List[str] = []
    async with httpx.AsyncClient(timeout=120) as c:
        for p in [x for x in prompts if x][:max_n]:
            try:
                ra = await _complete(c, a, p)
                rb = await _complete(c, b, p)
            except Exception as e:  # noqa: BLE001
                errors.append(str(e))
                continue
            winner = "tie"
            if judge and judge.get("url"):
                jp = (f"Prompt:\n{p}\n\n[A]:\n{ra}\n\n[B]:\n{rb}\n\n"
                      "Which response is better? Reply with ONLY 'A', 'B', or 'tie'.")
                try:
                    w = (await _complete(c, judge, jp)).strip().lower()
                    winner = "a" if w.startswith("a") else "b" if w.startswith("b") else "tie"
                except Exception as e:  # noqa: BLE001
                    errors.append(f"judge: {e}")
            tally[winner] += 1
            results.append({"prompt": p, "a": ra[:600], "b": rb[:600], "winner": winner})
    n = len(results)
    win_rate = {k: (round(v / n, 3) if n else 0.0) for k, v in tally.items()}
    return {"results": results, "tally": tally, "win_rate": win_rate, "n": n, "errors": errors[:5]}
