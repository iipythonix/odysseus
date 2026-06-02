import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Separator } from "@/components/ui/separator";
import { get, post, del } from "@/lib/api";
import { PageHeader } from "@/components/PageHeader";

export default function Knowledge() {
  const [kbs, setKbs] = useState<any[]>([]);
  const [name, setName] = useState("");
  const [cur, setCur] = useState<any>(null);
  const [src, setSrc] = useState("");
  const [text, setText] = useState("");
  const [addMsg, setAddMsg] = useState("");
  const [q, setQ] = useState("");
  const [results, setResults] = useState<any[] | null>(null);

  const load = () => get("/api/kb").then((d) => setKbs(d.kbs || []));
  useEffect(() => { load(); }, []);

  async function add() {
    if (!cur) return;
    setAddMsg("embedding…");
    try {
      const r = await post(`/api/kb/${cur.id}/add-text`, { source: src || "text", text });
      setAddMsg(`added ${r.added} chunks`);
      setText("");
      load();
    } catch (e: any) { setAddMsg(e.message); }
  }
  async function ask() {
    if (!cur || !q.trim()) return;
    setResults([]);
    try {
      const r = await post(`/api/kb/${cur.id}/query`, { q, k: 5 });
      setResults(r.results || []);
    } catch (e: any) { setAddMsg(e.message); }
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Knowledge bases" subtitle="Local RAG with citations (fastembed + numpy, offline)." />
      <Card>
        <CardHeader><CardTitle className="text-sm">Your knowledge bases</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <div className="flex gap-2">
            <Input className="max-w-xs" placeholder="New KB name" value={name} onChange={(e) => setName(e.target.value)} />
            <Button onClick={async () => { await post("/api/kb", { name: name || "Untitled" }); setName(""); load(); }}>Create</Button>
          </div>
          {kbs.length === 0 && <p className="text-sm text-muted-foreground">No knowledge bases yet.</p>}
          {kbs.map((k) => (
            <div key={k.id} className="flex items-center gap-2 border-b py-2 last:border-0 text-sm">
              <div className="flex-1"><b>{k.name}</b> <span className="text-muted-foreground text-xs">{k.chunk_count || 0} chunks · {(k.docs || []).length} docs</span></div>
              <Button variant="ghost" size="sm" onClick={() => { setCur(k); setResults(null); }}>Open</Button>
              <Button variant="ghost" size="sm" onClick={async () => { await del(`/api/kb/${k.id}`); if (cur?.id === k.id) setCur(null); load(); }}>Delete</Button>
            </div>
          ))}
        </CardContent>
      </Card>

      {cur && (
        <Card>
          <CardHeader><CardTitle className="text-sm">KB: {cur.name}</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <Input className="max-w-sm" placeholder="Source label (e.g. notes.md)" value={src} onChange={(e) => setSrc(e.target.value)} />
            <Textarea placeholder="Paste text to index…" value={text} onChange={(e) => setText(e.target.value)} />
            <div className="flex items-center gap-3">
              <Button onClick={add}>Add to KB</Button>
              <span className="text-xs text-muted-foreground">{addMsg}</span>
            </div>
            <Separator />
            <div className="flex gap-2">
              <Input placeholder="Ask the knowledge base…" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && ask()} />
              <Button onClick={ask}>Ask</Button>
            </div>
            {results?.length === 0 && <p className="text-sm text-muted-foreground">No matches.</p>}
            {results?.map((r, i) => (
              <div key={i} className="border-l-2 border-primary bg-muted/40 rounded-r-md px-3 py-2 text-sm">
                <div className="text-xs text-muted-foreground">{r.source} · score {r.score}</div>
                {r.text}
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
