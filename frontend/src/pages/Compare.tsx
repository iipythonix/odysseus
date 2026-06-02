import { useEffect, useRef, useState } from "react";
import { PageHeader } from "@/components/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { get, postForm } from "@/lib/api";
import { cn } from "@/lib/utils";

type ModelOpt = { key: string; label: string; endpoint_id?: string; model: string };

function deriveBase(url: string) { return (url || "").replace(/\/chat\/completions\/?$/, "").replace(/\/$/, ""); }

async function streamTo(session: string, message: string, onDelta: (t: string) => void, signal: AbortSignal) {
  const fd = new FormData();
  fd.append("session", session); fd.append("message", message); fd.append("mode", "chat");
  const res = await fetch("/api/chat_stream", { method: "POST", credentials: "same-origin", body: fd, signal });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
  const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = "";
  while (true) {
    const { value, done } = await reader.read(); if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const block = buf.slice(0, i); buf = buf.slice(i + 2);
      const line = block.split("\n").find((l) => l.startsWith("data: ")); if (!line) continue;
      const p = line.slice(6); if (p === "[DONE]") continue;
      try { const ev = JSON.parse(p); if (ev.delta !== undefined && !ev.thinking) onDelta(ev.delta); } catch { /* */ }
    }
  }
}

export default function Compare() {
  const [models, setModels] = useState<ModelOpt[]>([]);
  const [a, setA] = useState(""); const [b, setB] = useState("");
  const [blind, setBlind] = useState(true);
  const [prompt, setPrompt] = useState("");
  const [comp, setComp] = useState<any>(null);
  const [left, setLeft] = useState(""); const [right, setRight] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<any>(null);
  const [history, setHistory] = useState<any[]>([]);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    get("/api/models").then((d) => {
      const opts: ModelOpt[] = [];
      for (const it of d.items || []) for (const m of it.models || [])
        opts.push({ key: `${it.endpoint_id || it.url}|${m}`, label: `${it.name || it.host || "local"} · ${m}`, endpoint_id: it.endpoint_id || deriveBase(it.url), model: m });
      setModels(opts); setA(opts[0]?.key || ""); setB(opts[1]?.key || opts[0]?.key || "");
    }).catch(() => {});
    loadHistory();
  }, []);
  const loadHistory = () => get("/api/compare/history").then((d) => setHistory(d.comparisons || [])).catch(() => {});

  async function run() {
    const ma = models.find((m) => m.key === a), mb = models.find((m) => m.key === b);
    if (!ma || !mb || !prompt.trim()) return;
    setBusy(true); setResult(null); setLeft(""); setRight("");
    try {
      const c = await postForm("/api/compare/start", {
        prompt, model_a: ma.model, model_b: mb.model, endpoint_a: ma.endpoint_id, endpoint_b: mb.endpoint_id, is_blind: blind,
      });
      setComp(c);
      const ac = new AbortController(); abort.current = ac;
      await Promise.all([
        streamTo(c.session_left, prompt, (t) => setLeft((s) => s + t), ac.signal).catch(() => {}),
        streamTo(c.session_right, prompt, (t) => setRight((s) => s + t), ac.signal).catch(() => {}),
      ]);
    } catch { /* */ } finally { setBusy(false); abort.current = null; }
  }
  async function vote(winner: "left" | "right" | "tie") {
    if (!comp) return;
    const r = await postForm(`/api/compare/${comp.id}/vote`, { winner });
    setResult(r); loadHistory();
  }

  return (
    <div className="space-y-4">
      <PageHeader title="Compare" subtitle="Blind A/B test two models on the same prompt, then vote." />
      <Card>
        <CardContent className="space-y-3 pt-4">
          <div className="grid sm:grid-cols-2 gap-2">
            <Select value={a} onChange={(e) => setA(e.target.value)}>{models.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}</Select>
            <Select value={b} onChange={(e) => setB(e.target.value)}>{models.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}</Select>
          </div>
          <Textarea placeholder="Prompt to send to both…" value={prompt} onChange={(e) => setPrompt(e.target.value)} className="min-h-24" />
          <div className="flex items-center gap-3">
            <label className="text-sm flex items-center gap-2"><Checkbox checked={blind} onChange={(e) => setBlind((e.target as HTMLInputElement).checked)} /> Blind</label>
            <Button onClick={run} disabled={busy || !prompt.trim()} className="ml-auto">{busy ? "Running…" : "Run comparison"}</Button>
          </div>
        </CardContent>
      </Card>

      {comp && (
        <>
          <div className="grid md:grid-cols-2 gap-4">
            {[{ side: "left", text: left, model: result?.revealed?.left || comp.model_left }, { side: "right", text: right, model: result?.revealed?.right || comp.model_right }].map((pane) => (
              <Card key={pane.side}>
                <CardHeader><CardTitle className="text-sm">{blind && !result ? (pane.side === "left" ? "Model A" : "Model B") : pane.model}</CardTitle></CardHeader>
                <CardContent><div className="whitespace-pre-wrap text-sm min-h-24">{pane.text || (busy ? "…" : "")}</div></CardContent>
              </Card>
            ))}
          </div>
          {!result ? (
            <div className="flex justify-center gap-2">
              <Button variant="outline" onClick={() => vote("left")} disabled={busy}>◀ A is better</Button>
              <Button variant="outline" onClick={() => vote("tie")} disabled={busy}>Tie</Button>
              <Button variant="outline" onClick={() => vote("right")} disabled={busy}>B is better ▶</Button>
            </div>
          ) : (
            <p className="text-center text-sm">
              Winner: <b>{result.winner}</b> · A was <Badge variant="outline">{result.model_a}</Badge> · B was <Badge variant="outline">{result.model_b}</Badge>
            </p>
          )}
        </>
      )}

      {history.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-sm">Recent comparisons</CardTitle></CardHeader>
          <CardContent className="space-y-1 text-sm">
            {history.slice(0, 10).map((h, i) => (
              <div key={h.id || i} className={cn("flex items-center gap-2 border-b border-border/50 py-1.5 last:border-0")}>
                <span className="flex-1 truncate text-muted-foreground">{h.prompt}</span>
                <Badge variant="outline" className="text-[10px]">{h.winner}</Badge>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
