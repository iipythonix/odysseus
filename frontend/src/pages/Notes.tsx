import { useEffect, useMemo, useState } from "react";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Dialog } from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { get, post, put, del } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Pin, Archive, Trash2, Plus, X } from "lucide-react";

type Item = { text: string; done: boolean };
type Note = {
  id?: string; title?: string; content?: string | null; items?: Item[] | null;
  note_type?: string; color?: string; label?: string | null; pinned?: boolean;
  archived?: boolean; due_date?: string | null; updated_at?: string;
};

const COLORS = ["", "red", "orange", "yellow", "green", "blue", "purple"];
const colorAccent: Record<string, string> = {
  "": "border-border/60",
  red: "border-red-500/50", orange: "border-orange-500/50", yellow: "border-yellow-500/50",
  green: "border-green-500/50", blue: "border-blue-500/50", purple: "border-purple-500/50",
};
const colorDot: Record<string, string> = {
  "": "bg-muted", red: "bg-red-500", orange: "bg-orange-500", yellow: "bg-yellow-500",
  green: "bg-green-500", blue: "bg-blue-500", purple: "bg-purple-500",
};

export default function Notes() {
  const [notes, setNotes] = useState<Note[]>([]);
  const [archived, setArchived] = useState(false);
  const [label, setLabel] = useState("");
  const [editing, setEditing] = useState<Note | null>(null);

  const load = () => {
    const qs = new URLSearchParams();
    if (archived) qs.set("archived", "1");
    if (label) qs.set("label", label);
    return get(`/api/notes${qs.toString() ? "?" + qs : ""}`).then((d) => setNotes(d.notes || []));
  };
  useEffect(() => { load(); }, [archived, label]);

  const labels = useMemo(
    () => Array.from(new Set(notes.map((n) => n.label).filter(Boolean))) as string[],
    [notes]
  );
  const sorted = useMemo(
    () => [...notes].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned)),
    [notes]
  );

  async function togglePin(n: Note) { await post(`/api/notes/${n.id}/pin`); load(); }
  async function toggleArchive(n: Note) { await post(`/api/notes/${n.id}/archive`); load(); }
  async function remove(n: Note) { if (confirm("Delete this note?")) { await del(`/api/notes/${n.id}`); load(); } }
  async function toggleItem(n: Note, idx: number) {
    await post(`/api/notes/${n.id}/items/${idx}/toggle`);
    load();
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Notes"
        subtitle="Keep-style notes & checklists."
        action={<Button onClick={() => setEditing({ note_type: "note", color: "" })}><Plus className="size-4 mr-1" /> New note</Button>}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Select value={label} onChange={(e) => setLabel(e.target.value)} className="w-44">
          <option value="">All labels</option>
          {labels.map((l) => <option key={l} value={l}>{l}</option>)}
        </Select>
        <Button variant={archived ? "default" : "outline"} size="sm" onClick={() => setArchived((a) => !a)}>
          {archived ? "Viewing archived" : "Show archived"}
        </Button>
      </div>

      {sorted.length === 0 && <p className="text-sm text-muted-foreground">No notes yet.</p>}
      <div className="[column-gap:1rem] columns-1 sm:columns-2 lg:columns-3">
        {sorted.map((n) => (
          <div
            key={n.id}
            onClick={() => setEditing(n)}
            className={cn(
              "mb-4 break-inside-avoid cursor-pointer rounded-lg border bg-card/50 p-3 text-sm hover:gc-glow transition-shadow",
              colorAccent[n.color || ""]
            )}
          >
            <div className="flex items-start gap-2">
              <div className="flex-1 min-w-0">
                {n.title && <div className="font-medium truncate">{n.title}</div>}
              </div>
              {n.pinned && <Pin className="size-3.5 text-primary shrink-0" />}
            </div>
            {n.note_type === "todo" && n.items ? (
              <ul className="mt-1 space-y-1">
                {n.items.slice(0, 8).map((it, i) => (
                  <li key={i} className="flex items-center gap-2" onClick={(e) => { e.stopPropagation(); toggleItem(n, i); }}>
                    <Checkbox checked={it.done} readOnly />
                    <span className={cn(it.done && "line-through text-muted-foreground")}>{it.text}</span>
                  </li>
                ))}
                {n.items.length > 8 && <li className="text-xs text-muted-foreground">+{n.items.length - 8} more</li>}
              </ul>
            ) : (
              n.content && <p className="mt-1 whitespace-pre-wrap text-muted-foreground line-clamp-[12]">{n.content}</p>
            )}
            <div className="mt-2 flex items-center gap-2">
              {n.label && <Badge variant="secondary" className="text-[10px]">{n.label}</Badge>}
              <div className="ml-auto flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                <button className="text-muted-foreground hover:text-primary" onClick={() => togglePin(n)} title="Pin"><Pin className="size-3.5" /></button>
                <button className="text-muted-foreground hover:text-primary" onClick={() => toggleArchive(n)} title="Archive"><Archive className="size-3.5" /></button>
                <button className="text-muted-foreground hover:text-destructive" onClick={() => remove(n)} title="Delete"><Trash2 className="size-3.5" /></button>
              </div>
            </div>
          </div>
        ))}
      </div>

      {editing && <NoteEditor note={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
    </div>
  );
}

function NoteEditor({ note, onClose, onSaved }: { note: Note; onClose: () => void; onSaved: () => void }) {
  const [title, setTitle] = useState(note.title || "");
  const [type, setType] = useState(note.note_type || "note");
  const [content, setContent] = useState(note.content || "");
  const [items, setItems] = useState<Item[]>(note.items || []);
  const [color, setColor] = useState(note.color || "");
  const [label, setLabel] = useState(note.label || "");
  const [pinned, setPinned] = useState(!!note.pinned);
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    const body: any = {
      title, note_type: type, color, label: label || null, pinned,
      content: type === "todo" ? null : content,
      items: type === "todo" ? items.filter((i) => i.text.trim()) : null,
    };
    try {
      if (note.id) await put(`/api/notes/${note.id}`, body);
      else await post("/api/notes", body);
      onSaved();
    } finally { setBusy(false); }
  }

  return (
    <Dialog open onClose={onClose} title={note.id ? "Edit note" : "New note"}
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={busy}>{busy ? "Saving…" : "Save"}</Button></>}>
      <Input placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} />
      <div className="flex gap-2">
        <Select value={type} onChange={(e) => setType(e.target.value)} className="w-32">
          <option value="note">Note</option>
          <option value="todo">Checklist</option>
          <option value="goal">Goal</option>
        </Select>
        <Input placeholder="Label (optional)" value={label} onChange={(e) => setLabel(e.target.value)} />
      </div>
      {type === "todo" ? (
        <div className="space-y-2">
          {items.map((it, i) => (
            <div key={i} className="flex items-center gap-2">
              <Checkbox checked={it.done} onChange={(e) => setItems(items.map((x, j) => j === i ? { ...x, done: (e.target as HTMLInputElement).checked } : x))} />
              <Input value={it.text} onChange={(e) => setItems(items.map((x, j) => j === i ? { ...x, text: e.target.value } : x))} />
              <button className="text-muted-foreground hover:text-destructive" onClick={() => setItems(items.filter((_, j) => j !== i))}><X className="size-4" /></button>
            </div>
          ))}
          <Button variant="outline" size="sm" onClick={() => setItems([...items, { text: "", done: false }])}><Plus className="size-4 mr-1" /> Add item</Button>
        </div>
      ) : (
        <Textarea placeholder="Take a note…" value={content} onChange={(e) => setContent(e.target.value)} className="min-h-32" />
      )}
      <div className="flex items-center gap-3">
        <div className="flex gap-1.5">
          {COLORS.map((c) => (
            <button key={c} onClick={() => setColor(c)} title={c || "default"}
              className={cn("size-5 rounded-full border", colorDot[c], color === c ? "ring-2 ring-primary ring-offset-1 ring-offset-background" : "border-border/60")} />
          ))}
        </div>
        <label className="ml-auto flex items-center gap-2 text-sm"><Checkbox checked={pinned} onChange={(e) => setPinned((e.target as HTMLInputElement).checked)} /> Pinned</label>
      </div>
    </Dialog>
  );
}
