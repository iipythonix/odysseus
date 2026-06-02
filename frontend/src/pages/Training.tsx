import { useEffect, useRef, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { get, post, del } from "@/lib/api";
import { PageHeader } from "@/components/PageHeader";
import { Link } from "react-router-dom";

const PYTORCH_URL = "https://pytorch.org/get-started/locally/";

function Caps() {
  const [c, setC] = useState<any>(null);
  const [tok, setTok] = useState("");
  const [tokMsg, setTokMsg] = useState("");
  const [instMsg, setInstMsg] = useState("");
  const reload = () => get("/api/training/capabilities").then(setC).catch(() => {});
  useEffect(() => { reload(); }, []);
  if (!c) return null;
  const ready = c.ready ? <Badge variant="success">ready</Badge> : c.core_ready ? <Badge variant="warning">torch missing</Badge> : <Badge variant="warning">deps missing</Badge>;
  const hw = c.hardware || {};
  const pkgs: Record<string, boolean> = c.packages || {};
  const installable: string[] = c.installable || [];
  const installableMissing = installable.filter((p) => !pkgs[p]);

  async function install(packages: string[]) {
    if (!packages.length) return;
    setInstMsg(`Installing ${packages.join(", ")}… runs in the background (see the Jobs tab); reload when it finishes.`);
    try {
      await post("/api/training/install", { packages });
      setInstMsg(`Install started for ${packages.join(", ")}. Watch the Jobs tab, then reload this page.`);
    } catch (e: any) { setInstMsg(e.message); }
  }

  return (
    <Card><CardContent className="p-4 text-sm space-y-2">
      <div className="flex items-center gap-2">{ready}
        <span className="text-muted-foreground">{hw.has_gpu ? `${hw.gpu_name} · ${hw.gpu_vram_gb} GB VRAM × ${hw.gpu_count}` : "No CUDA GPU — only tiny/dry runs are practical"}</span>
      </div>
      <div className="flex gap-1 flex-wrap">
        {Object.entries(pkgs).map(([k, v]) => {
          if (v) return <Badge key={k} variant="success">{k} ✓</Badge>;
          if (installable.includes(k)) return (
            <button key={k} type="button" title={`Click to install ${k}`} onClick={() => install([k])}>
              <Badge variant="destructive" className="cursor-pointer hover:opacity-80">{k} ✗ — install</Badge>
            </button>
          );
          if (k === "torch") return (
            <a key={k} href={PYTORCH_URL} target="_blank" rel="noopener" title="Open pytorch.org for the right CUDA build">
              <Badge variant="destructive" className="cursor-pointer hover:opacity-80">{k} ✗ ↗</Badge>
            </a>
          );
          return <Badge key={k} variant="destructive">{k} ✗</Badge>;
        })}
      </div>
      {!c.ready && (
        <div className="flex items-center gap-3 flex-wrap text-xs">
          {installableMissing.length > 0 && <Button size="sm" variant="outline" onClick={() => install(installableMissing)}>Install missing deps ({installableMissing.length})</Button>}
          {!c.torch_installed && <a className="text-primary" href={PYTORCH_URL} target="_blank" rel="noopener">Install PyTorch ↗</a>}
          <Link className="text-primary" to="/doctor">Open Doctor →</Link>
          <span className="text-muted-foreground">or use a <b>dry run</b>.</span>
        </div>
      )}
      {instMsg && <p className="text-xs text-primary">{instMsg}</p>}
      <div className="flex items-center gap-2 pt-1 flex-wrap">
        <Input type="password" className="max-w-xs h-8"
          placeholder={c.hf_token_set ? "HuggingFace token set ✓ — paste to replace" : "HuggingFace token (hf_…) for gated repos"}
          value={tok} onChange={(e) => setTok(e.target.value)} />
        <Button size="sm" variant="outline" onClick={async () => {
          try { await post("/api/training/hf-token", { token: tok }); setTokMsg(tok ? "saved" : "cleared"); setTok(""); }
          catch (e: any) { setTokMsg(e.message); }
        }}>Save HF token</Button>
        <span className="text-xs text-muted-foreground">{tokMsg}</span>
      </div>
    </CardContent></Card>
  );
}

function useDatasets() {
  const [datasets, setDatasets] = useState<any[]>([]);
  const load = () => get("/api/training/datasets").then((d) => setDatasets(d.datasets || []));
  useEffect(() => { load(); }, []);
  return { datasets, reload: load };
}

function hyper(s: any) {
  return {
    epochs: parseFloat(s.epochs || "3"), learning_rate: parseFloat(s.lr || "0.0002"),
    quantization: s.quant || "4bit", lora_r: 16, lora_alpha: 32, max_seq_len: 1024,
    batch_size: 1, grad_accum: 8, merge_adapter: false,
    push_to_hub: !!s.push, hub_repo_id: (s.repo || "").trim(),
  };
}

export default function Training() {
  const { datasets, reload } = useDatasets();
  const [tab, setTab] = useState("finetune");
  return (
    <div className="space-y-6">
      <PageHeader title="Training & distillation" subtitle="Fine-tune (LoRA/QLoRA) and distill models locally." action={<a href="/serving" className="text-sm text-primary">Serving →</a>} />
      <Caps />
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="finetune">Fine-tune</TabsTrigger>
          <TabsTrigger value="distill">Distill</TabsTrigger>
          <TabsTrigger value="data">Datasets</TabsTrigger>
          <TabsTrigger value="jobs">Jobs</TabsTrigger>
        </TabsList>
        <TabsContent value="finetune"><Finetune datasets={datasets} onStart={() => setTab("jobs")} /></TabsContent>
        <TabsContent value="distill"><Distill datasets={datasets} onStart={() => setTab("jobs")} /></TabsContent>
        <TabsContent value="data"><Datasets datasets={datasets} reload={reload} /></TabsContent>
        <TabsContent value="jobs"><Jobs /></TabsContent>
      </Tabs>
    </div>
  );
}

function Finetune({ datasets, onStart }: { datasets: any[]; onStart: () => void }) {
  const [f, setF] = useState<any>({ base: "Qwen/Qwen2.5-0.5B-Instruct", dataset: "", epochs: "3", lr: "0.0002", quant: "4bit", dry: false });
  const [msg, setMsg] = useState("");
  const set = (k: string, v: any) => setF((s: any) => ({ ...s, [k]: v }));
  async function start() {
    if (!f.base.trim()) return setMsg("Base model required");
    if (!f.dataset) return setMsg("Pick a dataset");
    try {
      const r = await post("/api/training/finetune", { base_model: f.base.trim(), dataset: f.dataset, hyperparams: hyper(f), dry_run: f.dry });
      setMsg("Started job " + r.id); onStart();
    } catch (e: any) { setMsg(e.message); }
  }
  return (
    <Card><CardHeader><CardTitle className="text-sm">Fine-tune (LoRA / QLoRA)</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <div className="space-y-1"><Label>Base model</Label><Input value={f.base} onChange={(e) => set("base", e.target.value)} /></div>
        <div className="space-y-1"><Label>Dataset</Label><Select value={f.dataset} onChange={(e) => set("dataset", e.target.value)}><option value="">— pick —</option>{datasets.map((d) => <option key={d.name} value={d.name}>{d.name} ({d.rows})</option>)}</Select></div>
        <div className="grid sm:grid-cols-3 gap-3">
          <div className="space-y-1"><Label>Epochs</Label><Input type="number" step="0.5" value={f.epochs} onChange={(e) => set("epochs", e.target.value)} /></div>
          <div className="space-y-1"><Label>Learning rate</Label><Input type="number" step="0.00005" value={f.lr} onChange={(e) => set("lr", e.target.value)} /></div>
          <div className="space-y-1"><Label>Quantization</Label><Select value={f.quant} onChange={(e) => set("quant", e.target.value)}><option value="4bit">4-bit (QLoRA)</option><option value="8bit">8-bit</option><option value="none">none</option></Select></div>
        </div>
        <details>
          <summary className="text-xs text-muted-foreground cursor-pointer">Push to HuggingFace Hub</summary>
          <div className="flex items-center gap-3 mt-2 flex-wrap">
            <Label className="flex items-center gap-2 text-muted-foreground cursor-pointer"><Checkbox checked={!!f.push} onChange={(e) => set("push", e.target.checked)} /> push the adapter to the Hub when done</Label>
            <Input className="max-w-xs" placeholder="username/my-finetune" value={f.repo || ""} onChange={(e) => set("repo", e.target.value)} />
          </div>
        </details>
        <div className="flex items-center gap-3">
          <Button onClick={start}>Start fine-tune</Button>
          <Label className="flex items-center gap-2 text-muted-foreground cursor-pointer"><Checkbox checked={f.dry} onChange={(e) => set("dry", e.target.checked)} /> dry run</Label>
        </div>
        {msg && <p className="text-sm text-muted-foreground">{msg}</p>}
      </CardContent></Card>
  );
}

function Distill({ datasets, onStart }: { datasets: any[]; onStart: () => void }) {
  const [d, setD] = useState<any>({ base: "Qwen/Qwen2.5-0.5B-Instruct", prompts: "", ep: "", model: "", key: "", n: "200", dry: false });
  const [msg, setMsg] = useState("");
  const set = (k: string, v: any) => setD((s: any) => ({ ...s, [k]: v }));
  async function start() {
    if (!d.base.trim() || !d.prompts) return setMsg("Student + prompts required");
    if (!d.ep.trim() || !d.model.trim()) return setMsg("Teacher endpoint + model required");
    try {
      const r = await post("/api/training/distill", {
        base_model: d.base.trim(), prompts: d.prompts,
        teacher: { teacher_endpoint: d.ep.trim(), teacher_model: d.model.trim(), teacher_api_key: d.key, num_samples: parseInt(d.n || "200", 10) },
        hyperparams: hyper({ quant: "4bit" }), dry_run: d.dry,
      });
      setMsg("Started job " + r.id); onStart();
    } catch (e: any) { setMsg(e.message); }
  }
  return (
    <Card><CardHeader><CardTitle className="text-sm">Distill (teacher → student)</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <div className="grid sm:grid-cols-2 gap-3">
          <div className="space-y-1"><Label>Student model</Label><Input value={d.base} onChange={(e) => set("base", e.target.value)} /></div>
          <div className="space-y-1"><Label>Prompts dataset</Label><Select value={d.prompts} onChange={(e) => set("prompts", e.target.value)}><option value="">— pick —</option>{datasets.map((x) => <option key={x.name} value={x.name}>{x.name}</option>)}</Select></div>
          <div className="space-y-1"><Label>Teacher endpoint</Label><Input value={d.ep} onChange={(e) => set("ep", e.target.value)} placeholder="http://localhost:8002/v1" /></div>
          <div className="space-y-1"><Label>Teacher model</Label><Input value={d.model} onChange={(e) => set("model", e.target.value)} /></div>
          <div className="space-y-1"><Label>Teacher API key</Label><Input type="password" value={d.key} onChange={(e) => set("key", e.target.value)} /></div>
          <div className="space-y-1"><Label>Samples</Label><Input type="number" value={d.n} onChange={(e) => set("n", e.target.value)} /></div>
        </div>
        <div className="flex items-center gap-3">
          <Button onClick={start}>Start distillation</Button>
          <Label className="flex items-center gap-2 text-muted-foreground cursor-pointer"><Checkbox checked={d.dry} onChange={(e) => set("dry", e.target.checked)} /> dry run</Label>
        </div>
        {msg && <p className="text-sm text-muted-foreground">{msg}</p>}
      </CardContent></Card>
  );
}

function Datasets({ datasets, reload }: { datasets: any[]; reload: () => void }) {
  const [csName, setCsName] = useState("from-chats");
  const [csMax, setCsMax] = useState("");
  const [upName, setUpName] = useState("uploaded");
  const [upBody, setUpBody] = useState("");
  const [hf, setHf] = useState({ repo: "", split: "train", name: "", max: "" });
  const [msg, setMsg] = useState("");
  return (
    <div className="space-y-4">
      <Card><CardHeader><CardTitle className="text-sm">Datasets</CardTitle></CardHeader>
        <CardContent className="space-y-1 text-sm">
          {datasets.length === 0 && <p className="text-muted-foreground">No datasets yet.</p>}
          {datasets.map((d) => <div key={d.name} className="flex justify-between border-b py-1.5 last:border-0"><b>{d.name}</b><span className="text-muted-foreground text-xs">{d.rows} rows</span></div>)}
        </CardContent></Card>
      <Card><CardHeader><CardTitle className="text-sm">From HuggingFace Hub</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          <p className="text-xs text-muted-foreground">Loads a Hub dataset and maps common formats (Alpaca, ShareGPT, chat, prompt/completion). Needs the <code>datasets</code> package; gated repos use your HF token above.</p>
          <div className="flex gap-2 flex-wrap items-end">
            <Input className="max-w-[260px]" placeholder="org/dataset (e.g. tatsu-lab/alpaca)" value={hf.repo} onChange={(e) => setHf({ ...hf, repo: e.target.value })} />
            <Input className="max-w-[120px]" placeholder="split" value={hf.split} onChange={(e) => setHf({ ...hf, split: e.target.value })} />
            <Input className="max-w-[160px]" type="number" placeholder="max rows (0=all)" value={hf.max} onChange={(e) => setHf({ ...hf, max: e.target.value })} />
            <Button onClick={async () => { if (!hf.repo.trim()) return; setMsg("downloading…"); try { const r = await post("/api/training/datasets/from-hf", { repo_id: hf.repo.trim(), split: hf.split || "train", name: hf.name || null, max_rows: parseInt(hf.max || "0", 10) }); setMsg(`Imported ${r.name} (${r.rows} rows)`); reload(); } catch (e: any) { setMsg(e.message); } }}>Import</Button>
          </div>
        </CardContent></Card>
      <Card><CardHeader><CardTitle className="text-sm">Build from my chats</CardTitle></CardHeader>
        <CardContent className="flex gap-2 flex-wrap items-end">
          <Input className="max-w-[200px]" placeholder="name" value={csName} onChange={(e) => setCsName(e.target.value)} />
          <Input className="max-w-[160px]" type="number" placeholder="max pairs (0=all)" value={csMax} onChange={(e) => setCsMax(e.target.value)} />
          <Button onClick={async () => { try { const r = await post("/api/training/datasets/from-sessions", { name: csName, max_pairs: parseInt(csMax || "0", 10) }); setMsg(`Built ${r.name} (${r.rows} pairs)`); reload(); } catch (e: any) { setMsg(e.message); } }}>Build</Button>
          <span className="text-xs text-muted-foreground">{msg}</span>
        </CardContent></Card>
      <Card><CardHeader><CardTitle className="text-sm">Paste JSONL</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          <Input className="max-w-[260px]" placeholder="dataset name" value={upName} onChange={(e) => setUpName(e.target.value)} />
          <Textarea placeholder='{"prompt":"…","completion":"…"}' value={upBody} onChange={(e) => setUpBody(e.target.value)} />
          <Button onClick={async () => { try { const r = await post("/api/training/datasets/upload", { name: upName, content: upBody }); setMsg(`Saved ${r.name} (${r.rows})`); setUpBody(""); reload(); } catch (e: any) { setMsg(e.message); } }}>Save dataset</Button>
        </CardContent></Card>
    </div>
  );
}

function Jobs() {
  const [jobs, setJobs] = useState<any[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [log, setLog] = useState("");
  const esRef = useRef<EventSource | null>(null);
  const load = () => get("/api/training/jobs").then((d) => setJobs(d.jobs || []));
  useEffect(() => { load(); return () => esRef.current?.close(); }, []);

  function openLog(id: string) {
    setOpenId(id); setLog("");
    esRef.current?.close();
    const es = new EventSource(`/api/training/jobs/${id}/logs`);
    es.onmessage = (e) => {
      try {
        const d = JSON.parse(e.data);
        if (d.line !== undefined) setLog((l) => l + d.line + "\n");
        if (d.done) { setLog((l) => l + `\n— ${d.status} —\n`); es.close(); load(); }
      } catch { /* */ }
    };
    es.onerror = () => es.close();
    esRef.current = es;
  }

  const statusVariant: Record<string, any> = { running: "warning", done: "success", failed: "destructive", canceled: "destructive" };
  return (
    <div className="space-y-3">
      <Card><CardHeader className="flex-row items-center justify-between space-y-0"><CardTitle className="text-sm">Jobs</CardTitle><Button variant="outline" size="sm" onClick={load}>refresh</Button></CardHeader>
        <CardContent className="space-y-2">
          {jobs.length === 0 && <p className="text-sm text-muted-foreground">No jobs yet.</p>}
          {jobs.map((j) => (
            <div key={j.id} className="flex items-center gap-3 border-b py-2 last:border-0 text-sm">
              <Badge variant={statusVariant[j.status] || "secondary"}>{j.status}</Badge>
              <div className="flex-1 truncate">{j.mode}{j.dry_run ? " · dry" : ""} · {j.label || j.base_model || j.id}</div>
              <Button variant="ghost" size="sm" onClick={() => openLog(j.id)}>log</Button>
              {j.status === "done" && !j.dry_run && <Button variant="ghost" size="sm" onClick={async () => { try { const r = await post(`/api/serving/from-training/${j.id}`); alert(`Serving ${r.name} at ${r.base_url}`); } catch (e: any) { alert(e.message); } }}>serve</Button>}
              {j.status === "running"
                ? <Button variant="ghost" size="sm" onClick={async () => { await post(`/api/training/jobs/${j.id}/cancel`); load(); }}>cancel</Button>
                : <Button variant="ghost" size="sm" onClick={async () => { await del(`/api/training/jobs/${j.id}`); load(); }}>delete</Button>}
            </div>
          ))}
        </CardContent></Card>
      {openId && <pre className="bg-black/40 rounded-lg border p-3 text-xs max-h-[340px] overflow-auto whitespace-pre-wrap">{log || "…"}</pre>}
    </div>
  );
}
