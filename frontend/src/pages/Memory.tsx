import { useEffect, useMemo, useState } from "react";
import { PageHeader } from "@/components/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Dialog } from "@/components/ui/dialog";
import { get, post, del, postForm } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Plus, Pin, Trash2, Wand2 } from "lucide-react";

type Mem = {
  id: string; text: string; category?: string; source?: string;
  timestamp?: number; pinned?: boolean; uses?: number; session_name?: string;
};
const CATS = ["fact", "identity", "preference", "contact", "project", "goal", "task"];

export default function Memory() {
  const [items, setItems] = useState<Mem[]>([]);
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("");
  const [editing, setEditing] = useState<Mem | null>(null);
  const [status, setStatus] = useState("");

  const load = () => get("/api/memory").then((d) => setItems(d.memory || []));
  useEffect(() => { load(); }, []);

  const filtered = useMemo(() => {
    let list = items;
    if (cat) list = list.filter((m) => m.category === cat);
    if (q.trim()) { const s = q.toLowerCase(); list = list.filter((m) => m.text.toLowerCase().includes(s)); }
    return [...list].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || (b.timestamp || 0) - (a.timestamp || 0));
  }, [items, q, cat]);

  async function togglePin(m: Mem) { await postForm(`/api/memory/${m.id}/pin`, { pinned: !m.pinned }); load(); }
  async function remove(m: Mem) { if (confirm("Delete this memory?")) { await del(`/api/memory/${m.id}`); load(); } }
  async function audit() {
    setStatus("auditing…");
    try { const r = await postForm("/api/memory/audit", {}); setStatus(r.already_tidy ? "already tidy" : `removed ${r.removed} (→ ${r.after})`); load(); }
    catch (e: any) { setStatus(e.message); }
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Memory" subtitle="Long-term facts the agent recalls. Pinned are always in context."
        action={<div className="flex gap-2">
          <Button variant="outline" onClick={audit}><Wand2 className="size-4 mr-1" /> Tidy</Button>
          <Button onClick={() => setEditing({ id: "", text: "", category: "fact" })}><Plus className="size-4 mr-1" /> Add</Button>
        </div>} />
      <div className="flex flex-wrap items-center gap-2">
        <Input className="max-w-xs" placeholder="Search memories…" value={q} onChange={(e) => setQ(e.target.value)} />
        <Select value={cat} onChange={(e) => setCat(e.target.value)} className="w-40">
          <option value="">All categories</option>
          {CATS.map((c) => <option key={c} value={c}>{c}</option>)}
        </Select>
        {status && <span className="text-xs text-muted-foreground">{status}</span>}
      </div>

      <Card>
        <CardHeader><CardTitle className="text-sm">{filtered.length} memories</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          {filtered.length === 0 && <p className="text-sm text-muted-foreground">No memories.</p>}
          {filtered.map((m) => (
            <div key={m.id} className={cn("flex items-start gap-3 border-b border-border/50 py-2 last:border-0", m.pinned && "bg-primary/5 -mx-2 px-2 rounded")}>
              <div className="flex-1 min-w-0">
                <button className="text-sm text-left hover:text-primary" onClick={() => setEditing(m)}>{m.text}</button>
                <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                  <Badge variant="outline" className="text-[10px]">{m.category || "fact"}</Badge>
                  {m.session_name && <span>· {m.session_name}</span>}
                  {!!m.uses && <span>· used {m.uses}×</span>}
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button className={cn("p-1 hover:text-primary", m.pinned ? "text-primary" : "text-muted-foreground")} title="Pin" onClick={() => togglePin(m)}><Pin className="size-4" /></button>
                <button className="p-1 text-muted-foreground hover:text-destructive" title="Delete" onClick={() => remove(m)}><Trash2 className="size-4" /></button>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      {editing && <MemEditor mem={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
    </div>
  );
}

function MemEditor({ mem, onClose, onSaved }: { mem: Mem; onClose: () => void; onSaved: () => void }) {
  const [text, setText] = useState(mem.text);
  const [category, setCategory] = useState(mem.category || "fact");
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try {
      if (mem.id) await postForm(`/api/memory/${mem.id}`, { text, category }, "PUT");
      else await post("/api/memory/add", { text, category, source: "user" });
      onSaved();
    } finally { setBusy(false); }
  }
  return (
    <Dialog open onClose={onClose} title={mem.id ? "Edit memory" : "Add memory"}
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={busy || !text.trim()}>{busy ? "Saving…" : "Save"}</Button></>}>
      <Textarea placeholder="Something to remember…" value={text} onChange={(e) => setText(e.target.value)} className="min-h-28" />
      <Select value={category} onChange={(e) => setCategory(e.target.value)} className="w-40">
        {CATS.map((c) => <option key={c} value={c}>{c}</option>)}
      </Select>
    </Dialog>
  );
}
