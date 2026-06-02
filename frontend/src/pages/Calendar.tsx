import { useEffect, useMemo, useState } from "react";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog } from "@/components/ui/dialog";
import { get, post, put, del } from "@/lib/api";
import { cn } from "@/lib/utils";
import { ChevronLeft, ChevronRight, Plus, Sparkles, Trash2 } from "lucide-react";

type Ev = {
  uid?: string; summary?: string; dtstart?: string; dtend?: string; all_day?: boolean;
  description?: string; location?: string; calendar_href?: string; color?: string;
};
const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const toLocalInput = (iso?: string) => {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso.slice(0, 16);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export default function Calendar() {
  const today = new Date();
  const [cur, setCur] = useState({ y: today.getFullYear(), m: today.getMonth() });
  const [events, setEvents] = useState<Ev[]>([]);
  const [cals, setCals] = useState<any[]>([]);
  const [editing, setEditing] = useState<Ev | null>(null);
  const [quick, setQuick] = useState("");

  const monthStart = useMemo(() => new Date(cur.y, cur.m, 1), [cur]);
  const monthEnd = useMemo(() => new Date(cur.y, cur.m + 1, 0), [cur]);

  const load = () => get(`/api/calendar/events?start=${ymd(monthStart)}&end=${ymd(monthEnd)}`).then((d) => setEvents(d.events || [])).catch(() => setEvents([]));
  useEffect(() => { load(); }, [cur]);
  useEffect(() => { get("/api/calendar/calendars").then((d) => setCals(d.calendars || [])).catch(() => {}); }, []);

  const byDay = useMemo(() => {
    const map: Record<string, Ev[]> = {};
    for (const e of events) { const k = (e.dtstart || "").slice(0, 10); if (k) (map[k] = map[k] || []).push(e); }
    return map;
  }, [events]);

  const cells: (Date | null)[] = [];
  for (let i = 0; i < monthStart.getDay(); i++) cells.push(null);
  for (let d = 1; d <= monthEnd.getDate(); d++) cells.push(new Date(cur.y, cur.m, d));

  async function quickAdd() {
    if (!quick.trim()) return;
    try {
      const r = await post("/api/calendar/quick-parse", { text: quick, tz: Intl.DateTimeFormat().resolvedOptions().timeZone });
      if (r.ok && r.event) { setEditing(r.event); setQuick(""); }
    } catch { /* */ }
  }
  const shift = (n: number) => setCur(({ y, m }) => { const d = new Date(y, m + n, 1); return { y: d.getFullYear(), m: d.getMonth() }; });

  return (
    <div className="space-y-4">
      <PageHeader title="Calendar" subtitle={monthStart.toLocaleString(undefined, { month: "long", year: "numeric" })}
        action={<Button onClick={() => setEditing({ dtstart: ymd(new Date()) + "T09:00" })}><Plus className="size-4 mr-1" /> New event</Button>} />
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="icon" onClick={() => shift(-1)}><ChevronLeft className="size-4" /></Button>
        <Button variant="outline" size="sm" onClick={() => setCur({ y: today.getFullYear(), m: today.getMonth() })}>Today</Button>
        <Button variant="outline" size="icon" onClick={() => shift(1)}><ChevronRight className="size-4" /></Button>
        <div className="flex gap-2 ml-auto">
          <Input className="w-72" placeholder='Quick add: "Lunch with Sam friday 1pm"' value={quick} onChange={(e) => setQuick(e.target.value)} onKeyDown={(e) => e.key === "Enter" && quickAdd()} />
          <Button variant="outline" onClick={quickAdd}><Sparkles className="size-4" /></Button>
        </div>
      </div>

      <div className="grid grid-cols-7 gap-px rounded-lg border border-border/60 bg-border/40 overflow-hidden text-sm">
        {WD.map((w) => <div key={w} className="bg-card px-2 py-1 text-xs uppercase tracking-wide text-muted-foreground text-center">{w}</div>)}
        {cells.map((d, i) => {
          const key = d ? ymd(d) : `b${i}`;
          const isToday = d && ymd(d) === ymd(today);
          return (
            <div key={key} className={cn("min-h-24 bg-card p-1", !d && "opacity-40")}
              onClick={() => d && setEditing({ dtstart: ymd(d) + "T09:00" })}>
              {d && (
                <>
                  <div className={cn("text-xs px-1", isToday && "inline-block rounded bg-primary text-primary-foreground")}>{d.getDate()}</div>
                  <div className="mt-1 space-y-0.5">
                    {(byDay[ymd(d)] || []).slice(0, 4).map((e, j) => (
                      <button key={j} onClick={(ev) => { ev.stopPropagation(); setEditing(e); }}
                        className="block w-full truncate rounded px-1 text-left text-[11px] hover:gc-glow"
                        style={{ background: (e.color || "oklch(var(--primary)/0.18)"), color: "inherit" }}>
                        {e.all_day ? "" : (e.dtstart || "").slice(11, 16) + " "}{e.summary || "(busy)"}
                      </button>
                    ))}
                    {(byDay[ymd(d)] || []).length > 4 && <div className="text-[10px] text-muted-foreground px-1">+{byDay[ymd(d)].length - 4}</div>}
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>

      {editing && <EventEditor ev={editing} cals={cals} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
    </div>
  );
}

function EventEditor({ ev, cals, onClose, onSaved }: { ev: Ev; cals: any[]; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState<Ev>({ ...ev });
  const [busy, setBusy] = useState(false);
  const upd = (k: keyof Ev, v: any) => setF((p) => ({ ...p, [k]: v }));

  async function save() {
    setBusy(true);
    try {
      if (f.uid) await put(`/api/calendar/events/${encodeURIComponent(f.uid)}`, f);
      else await post("/api/calendar/events", f);
      onSaved();
    } finally { setBusy(false); }
  }
  async function remove() {
    if (!f.uid) return onClose();
    if (confirm("Delete this event?")) { await del(`/api/calendar/events/${encodeURIComponent(f.uid)}`); onSaved(); }
  }

  return (
    <Dialog open onClose={onClose} title={f.uid ? "Edit event" : "New event"}
      footer={<>
        {f.uid && <Button variant="outline" onClick={remove} className="mr-auto text-destructive"><Trash2 className="size-4 mr-1" /> Delete</Button>}
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button onClick={save} disabled={busy || !f.summary}>{busy ? "Saving…" : "Save"}</Button>
      </>}>
      <Input placeholder="Title" value={f.summary || ""} onChange={(e) => upd("summary", e.target.value)} />
      <label className="flex items-center gap-2 text-sm"><Checkbox checked={!!f.all_day} onChange={(e) => upd("all_day", (e.target as HTMLInputElement).checked)} /> All day</label>
      <div className="grid grid-cols-2 gap-2">
        <div><label className="text-xs text-muted-foreground">Start</label>
          <Input type={f.all_day ? "date" : "datetime-local"} value={f.all_day ? (f.dtstart || "").slice(0, 10) : toLocalInput(f.dtstart)} onChange={(e) => upd("dtstart", e.target.value)} /></div>
        <div><label className="text-xs text-muted-foreground">End</label>
          <Input type={f.all_day ? "date" : "datetime-local"} value={f.all_day ? (f.dtend || "").slice(0, 10) : toLocalInput(f.dtend)} onChange={(e) => upd("dtend", e.target.value)} /></div>
      </div>
      <Input placeholder="Location" value={f.location || ""} onChange={(e) => upd("location", e.target.value)} />
      {cals.length > 0 && (
        <Select value={f.calendar_href || ""} onChange={(e) => upd("calendar_href", e.target.value)}>
          <option value="">Default calendar</option>
          {cals.map((c) => <option key={c.href} value={c.href}>{c.name}</option>)}
        </Select>
      )}
      <Textarea placeholder="Notes" value={f.description || ""} onChange={(e) => upd("description", e.target.value)} />
    </Dialog>
  );
}
