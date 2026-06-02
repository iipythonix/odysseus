import { useEffect, useState } from "react";
import { PageHeader } from "@/components/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { get, postForm } from "@/lib/api";
import { Download, Cpu, Search, HardDrive } from "lucide-react";

export default function Cookbook() {
  const [gpus, setGpus] = useState<any[]>([]);
  const [cached, setCached] = useState<any[]>([]);
  const [repo, setRepo] = useState("");
  const [vram, setVram] = useState("16");
  const [hf, setHf] = useState<any[]>([]);
  const [msg, setMsg] = useState("");
  const [searching, setSearching] = useState(false);

  const loadCached = () => get("/api/model/cached?filter=downloaded&limit=50").then((d) => setCached(d.models || [])).catch(() => setCached([]));
  useEffect(() => {
    get("/api/cookbook/gpus").then((d) => setGpus(d.gpus || [])).catch(() => {});
    loadCached();
  }, []);

  async function download(repoId: string) {
    if (!repoId) return;
    setMsg(`queuing ${repoId}…`);
    try { const r = await postForm("/api/model/download", { repo_id: repoId }); setMsg(`download ${r.status || "started"} (job ${r.job_id || "?"})`); setTimeout(loadCached, 1500); }
    catch (e: any) { setMsg(e.message); }
  }
  async function searchHf() {
    setSearching(true);
    try { const d = await get(`/api/cookbook/hf-latest?vram_gb=${vram}&limit=20`); setHf(d.models || []); }
    catch { setHf([]); } finally { setSearching(false); }
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Cookbook" subtitle="Discover, download, and cache local models. Serve them from the Serving page." />

      <Card>
        <CardHeader><CardTitle className="text-sm flex items-center gap-2"><Cpu className="size-4" /> GPUs</CardTitle></CardHeader>
        <CardContent className="space-y-1 text-sm">
          {gpus.length === 0 && <p className="text-muted-foreground">No GPUs detected (or nvidia-smi unavailable).</p>}
          {gpus.map((g, i) => (
            <div key={i} className="flex items-center gap-2 border-b border-border/50 py-1.5 last:border-0">
              <span className="flex-1">{g.name}</span>
              <Badge variant="outline" className="text-[10px]">{g.vram || g.memory_total || "?"} VRAM</Badge>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-sm">Download a model</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <div className="flex gap-2">
            <Input placeholder="HuggingFace repo id (e.g. meta-llama/Llama-3.1-8B-Instruct)" value={repo} onChange={(e) => setRepo(e.target.value)} onKeyDown={(e) => e.key === "Enter" && download(repo)} />
            <Button onClick={() => download(repo)} disabled={!repo}><Download className="size-4 mr-1" /> Download</Button>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">Suggest by VRAM:</span>
            <Input className="w-20" type="number" value={vram} onChange={(e) => setVram(e.target.value)} />
            <span className="text-xs text-muted-foreground">GB</span>
            <Button size="sm" variant="outline" onClick={searchHf} disabled={searching}><Search className="size-4 mr-1" /> {searching ? "…" : "Find"}</Button>
          </div>
          {msg && <p className="text-xs text-muted-foreground">{msg}</p>}
          {hf.length > 0 && (
            <div className="space-y-1">
              {hf.map((m, i) => (
                <div key={m.id || m.repo_id || i} className="flex items-center gap-2 border-b border-border/50 py-1.5 last:border-0 text-sm">
                  <span className="flex-1 truncate">{m.id || m.repo_id}{m.downloads && <span className="text-xs text-muted-foreground ml-2">{m.downloads} dl</span>}</span>
                  <Button size="sm" variant="ghost" onClick={() => download(m.id || m.repo_id)}><Download className="size-4" /></Button>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-sm flex items-center gap-2"><HardDrive className="size-4" /> Cached models</CardTitle></CardHeader>
        <CardContent className="space-y-1 text-sm">
          {cached.length === 0 && <p className="text-muted-foreground">No models cached yet.</p>}
          {cached.map((m, i) => (
            <div key={m.repo_id || m.id || i} className="flex items-center gap-2 border-b border-border/50 py-1.5 last:border-0">
              <span className="flex-1 truncate">{m.repo_id || m.id || m.name}</span>
              {m.size && <Badge variant="outline" className="text-[10px]">{m.size}</Badge>}
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
