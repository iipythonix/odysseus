import { useEffect, useState } from "react";
import { PageHeader } from "@/components/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Dialog } from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { get, post, put, del } from "@/lib/api";
import { Plus, Play, Pause, RotateCcw, Trash2, Sparkles } from "lucide-react";

type Task = {
  id?: string; name?: string; prompt?: string; task_type?: string; action?: string;
  schedule?: string; scheduled_time?: string; scheduled_day?: number; cron_expression?: string;
  status?: string; next_run?: string; output_target?: string; model?: string;
  notifications_enabled?: boolean; last_run?: any;
};

export default function Tasks() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [recent, setRecent] = useState<any[]>([]);
  const [editing, setEditing] = useState<Task | null>(null);
  const [meta, setMeta] = useState<{ actions: any[]; targets: any[] }>({ actions: [], targets: [] });

  const load = () => get("/api/tasks?include_last_run=1").then((d) => setTasks(d.tasks || []));
  const loadRecent = () => get("/api/tasks/runs/recent?limit=25").then((d) => setRecent(d.runs || [])).catch(() => {});
  useEffect(() => {
    load(); loadRecent();
    Promise.all([
      get("/api/tasks/meta/actions").catch(() => ({ actions: [] })),
      get("/api/tasks/meta/output-targets").catch(() => ({ targets: [] })),
    ]).then(([a, t]) => setMeta({ actions: a.actions || [], targets: t.targets || [] }));
  }, []);

  async function action(t: Task, verb: "pause" | "resume" | "revert") { await post(`/api/tasks/${t.id}/${verb}`); load(); }
  async function run(t: Task) { await post(`/api/tasks/${t.id}/run?force=true`); setTimeout(loadRecent, 800); }
  async function remove(t: Task) { if (confirm(`Delete task "${t.name || t.id}"?`)) { await del(`/api/tasks/${t.id}`); load(); } }

  const scheduleLabel = (t: Task) => {
    if (t.cron_expression) return `cron ${t.cron_expression}`;
    if (t.schedule === "once") return "once";
    return [t.schedule, t.scheduled_time && `@ ${t.scheduled_time} UTC`].filter(Boolean).join(" ");
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Tasks" subtitle="Scheduled & recurring agent prompts and actions."
        action={<Button onClick={() => setEditing({ task_type: "llm", schedule: "daily", scheduled_time: "09:00", output_target: "session" })}><Plus className="size-4 mr-1" /> New task</Button>} />

      <Card>
        <CardHeader><CardTitle className="text-sm">Scheduled tasks</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          {tasks.length === 0 && <p className="text-sm text-muted-foreground">No tasks yet.</p>}
          {tasks.map((t) => (
            <div key={t.id} className="flex items-center gap-3 border-b border-border/50 py-2 last:border-0">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <button className="font-medium truncate hover:text-primary" onClick={() => setEditing(t)}>{t.name || "(unnamed)"}</button>
                  <Badge variant={t.status === "paused" ? "secondary" : "default"} className="text-[10px]">{t.status || "active"}</Badge>
                  <Badge variant="outline" className="text-[10px]">{t.task_type}</Badge>
                </div>
                <div className="text-xs text-muted-foreground truncate">
                  {scheduleLabel(t)} → {t.output_target}{t.last_run?.status ? ` · last: ${t.last_run.status}` : ""}
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button className="text-muted-foreground hover:text-primary p-1" title="Run now" onClick={() => run(t)}><Play className="size-4" /></button>
                {t.status === "paused"
                  ? <button className="text-muted-foreground hover:text-primary p-1" title="Resume" onClick={() => action(t, "resume")}><Play className="size-4" /></button>
                  : <button className="text-muted-foreground hover:text-primary p-1" title="Pause" onClick={() => action(t, "pause")}><Pause className="size-4" /></button>}
                <button className="text-muted-foreground hover:text-primary p-1" title="Revert to default" onClick={() => action(t, "revert")}><RotateCcw className="size-4" /></button>
                <button className="text-muted-foreground hover:text-destructive p-1" title="Delete" onClick={() => remove(t)}><Trash2 className="size-4" /></button>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-sm">Recent runs</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          {recent.length === 0 && <p className="text-sm text-muted-foreground">No runs yet.</p>}
          {recent.map((r) => (
            <div key={r.id} className="text-sm border-b border-border/50 py-2 last:border-0">
              <div className="flex items-center gap-2">
                <Badge variant={r.status === "success" ? "default" : "secondary"} className="text-[10px]">{r.status}</Badge>
                <span className="font-medium">{r.task_name || r.task_id?.slice(0, 8)}</span>
                <span className="text-xs text-muted-foreground ml-auto">{r.started_at?.replace("T", " ").slice(0, 16)}</span>
              </div>
              {(r.result || r.error) && <p className="mt-1 text-xs text-muted-foreground line-clamp-3 whitespace-pre-wrap">{r.error || r.result}</p>}
            </div>
          ))}
        </CardContent>
      </Card>

      {editing && <TaskEditor task={editing} meta={meta} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
    </div>
  );
}

function TaskEditor({ task, meta, onClose, onSaved }: { task: Task; meta: { actions: any[]; targets: any[] }; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState<Task>({ ...task });
  const [nl, setNl] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const upd = (k: keyof Task, v: any) => setF((p) => ({ ...p, [k]: v }));

  async function parse() {
    if (!nl.trim()) return;
    setBusy(true); setErr("");
    try {
      const r = await post("/api/tasks/parse", { description: nl });
      if (r.success && r.draft) setF((p) => ({ ...p, ...r.draft }));
      else setErr(r.message || "could not parse");
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  async function save() {
    setBusy(true); setErr("");
    try {
      if (f.id) await put(`/api/tasks/${f.id}`, f);
      else await post("/api/tasks", f);
      onSaved();
    } catch (e: any) { setErr(e.message); setBusy(false); }
  }

  return (
    <Dialog open onClose={onClose} title={f.id ? "Edit task" : "New task"} className="max-w-xl"
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={busy}>{busy ? "Saving…" : "Save"}</Button></>}>
      {!f.id && (
        <div className="flex gap-2">
          <Input placeholder='Describe it: "every weekday 7am summarize my emails"' value={nl} onChange={(e) => setNl(e.target.value)} onKeyDown={(e) => e.key === "Enter" && parse()} />
          <Button variant="outline" onClick={parse} disabled={busy}><Sparkles className="size-4 mr-1" /> Parse</Button>
        </div>
      )}
      <Input placeholder="Task name" value={f.name || ""} onChange={(e) => upd("name", e.target.value)} />
      <div className="flex gap-2">
        <Select value={f.task_type} onChange={(e) => upd("task_type", e.target.value)} className="w-36">
          <option value="llm">LLM prompt</option>
          <option value="research">Research</option>
          <option value="action">Built-in action</option>
        </Select>
        {f.task_type === "action" ? (
          <Select value={f.action || ""} onChange={(e) => upd("action", e.target.value)} className="flex-1">
            <option value="">Select action…</option>
            {meta.actions.map((a) => <option key={a.name} value={a.name}>{a.name}</option>)}
          </Select>
        ) : (
          <Select value={f.output_target || "session"} onChange={(e) => upd("output_target", e.target.value)} className="flex-1">
            {(meta.targets.length ? meta.targets : [{ value: "session", label: "Session" }, { value: "email", label: "Email" }, { value: "notification", label: "Notification" }]).map((t: any) => <option key={t.value} value={t.value}>{t.label}</option>)}
          </Select>
        )}
      </div>
      {f.task_type !== "action" && (
        <Textarea placeholder="Prompt…" value={f.prompt || ""} onChange={(e) => upd("prompt", e.target.value)} className="min-h-24" />
      )}
      <div className="flex gap-2">
        <Select value={f.schedule} onChange={(e) => upd("schedule", e.target.value)} className="w-32">
          <option value="once">Once</option>
          <option value="daily">Daily</option>
          <option value="weekly">Weekly</option>
          <option value="monthly">Monthly</option>
          <option value="cron">Cron</option>
        </Select>
        {f.schedule === "cron" ? (
          <Input placeholder="0 7 * * 1-5" value={f.cron_expression || ""} onChange={(e) => upd("cron_expression", e.target.value)} />
        ) : (
          <Input type="time" value={f.scheduled_time || "09:00"} onChange={(e) => upd("scheduled_time", e.target.value)} className="w-36" />
        )}
        <Input placeholder="Model (optional)" value={f.model || ""} onChange={(e) => upd("model", e.target.value)} />
      </div>
      <label className="flex items-center gap-2 text-sm">
        <Checkbox checked={!!f.notifications_enabled} onChange={(e) => upd("notifications_enabled", (e.target as HTMLInputElement).checked)} /> Notify on completion
      </label>
      {err && <p className="text-sm text-destructive">{err}</p>}
    </Dialog>
  );
}
