import { useEffect, useState } from "react";
import { PageHeader } from "@/components/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Dialog } from "@/components/ui/dialog";
import { get, post, del } from "@/lib/api";
import { Plus, Trash2, Pencil } from "lucide-react";

type Skill = { id?: string; name: string; description?: string; when_to_use?: string; category?: string };
type Builtin = { name: string; description?: string; is_overridden?: boolean };

export default function Skills() {
  const [skills, setSkills] = useState<Skill[]>([]);
  const [builtin, setBuiltin] = useState<Builtin[]>([]);
  const [editing, setEditing] = useState<Skill | null>(null);
  const [adding, setAdding] = useState(false);

  const load = () => get("/api/skills").then((d) => setSkills(d.skills || [])).catch(() => setSkills([]));
  useEffect(() => {
    load();
    get("/api/skills/builtin").then((d) => setBuiltin(d.builtin || [])).catch(() => {});
  }, []);

  async function remove(s: Skill) {
    if (confirm(`Delete skill "${s.name}"?`)) { await del(`/api/skills/${encodeURIComponent(s.name)}`); load(); }
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Skills" subtitle="Reusable SKILL.md procedures the agent can invoke."
        action={<Button onClick={() => setAdding(true)}><Plus className="size-4 mr-1" /> New skill</Button>} />

      <Card>
        <CardHeader><CardTitle className="text-sm">Your skills</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          {skills.length === 0 && <p className="text-sm text-muted-foreground">No learned skills yet.</p>}
          {skills.map((s) => (
            <div key={s.name} className="flex items-start gap-3 border-b border-border/50 py-2 last:border-0 text-sm">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2"><span className="font-medium">{s.name}</span>{s.category && <Badge variant="outline" className="text-[10px]">{s.category}</Badge>}</div>
                <div className="text-xs text-muted-foreground">{s.description || s.when_to_use}</div>
              </div>
              <button className="p-1 text-muted-foreground hover:text-primary" title="Edit source" onClick={() => setEditing(s)}><Pencil className="size-4" /></button>
              <button className="p-1 text-muted-foreground hover:text-destructive" title="Delete" onClick={() => remove(s)}><Trash2 className="size-4" /></button>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-sm">Built-in capabilities</CardTitle></CardHeader>
        <CardContent className="space-y-1">
          {builtin.map((b) => (
            <div key={b.name} className="flex items-center gap-2 border-b border-border/50 py-1.5 last:border-0 text-sm">
              <span className="font-medium">{b.name}</span>
              {b.is_overridden && <Badge variant="secondary" className="text-[10px]">overridden</Badge>}
              <span className="text-xs text-muted-foreground truncate flex-1">{b.description}</span>
            </div>
          ))}
        </CardContent>
      </Card>

      {editing && <SkillSource skill={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
      {adding && <AddSkill onClose={() => setAdding(false)} onSaved={() => { setAdding(false); load(); }} />}
    </div>
  );
}

function SkillSource({ skill, onClose, onSaved }: { skill: Skill; onClose: () => void; onSaved: () => void }) {
  const [md, setMd] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => { get(`/api/skills/${encodeURIComponent(skill.name)}/markdown`).then((d) => setMd(d.markdown || "")).catch((e) => setErr(e.message)); }, [skill]);
  async function save() {
    setBusy(true); setErr("");
    try { await post(`/api/skills/${encodeURIComponent(skill.name)}/markdown`, { markdown: md }); onSaved(); }
    catch (e: any) { setErr(e.message); setBusy(false); }
  }
  return (
    <Dialog open onClose={onClose} title={`SKILL.md — ${skill.name}`} className="max-w-2xl"
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={busy}>{busy ? "Saving…" : "Save"}</Button></>}>
      <Textarea value={md} onChange={(e) => setMd(e.target.value)} className="min-h-[55vh] font-mono text-[12px]" spellCheck={false} />
      {err && <p className="text-sm text-destructive">{err}</p>}
    </Dialog>
  );
}

function AddSkill({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ name: "", description: "", when_to_use: "", procedure: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  async function save() {
    setBusy(true); setErr("");
    try {
      await post("/api/skills/add", {
        name: f.name, description: f.description, when_to_use: f.when_to_use,
        procedure: f.procedure.split("\n").map((s) => s.trim()).filter(Boolean),
      });
      onSaved();
    } catch (e: any) { setErr(e.message); setBusy(false); }
  }
  return (
    <Dialog open onClose={onClose} title="New skill"
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={busy || !f.name}>{busy ? "Adding…" : "Add"}</Button></>}>
      <Input placeholder="Name (e.g. deploy-to-staging)" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
      <Input placeholder="Short description" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
      <Textarea placeholder="When to use this skill…" value={f.when_to_use} onChange={(e) => setF({ ...f, when_to_use: e.target.value })} />
      <Textarea placeholder="Procedure — one step per line" value={f.procedure} onChange={(e) => setF({ ...f, procedure: e.target.value })} className="min-h-32" />
      {err && <p className="text-sm text-destructive">{err}</p>}
    </Dialog>
  );
}
