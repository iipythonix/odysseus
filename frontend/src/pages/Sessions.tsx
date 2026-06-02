import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { PageHeader } from "@/components/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { get, post, del, postForm } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Star, Archive, ArchiveRestore, Trash2, Download, MessageSquare, Pencil } from "lucide-react";

type Session = {
  id: string; name?: string; model?: string; total_tokens?: number; message_count?: number;
  is_important?: boolean; archived?: boolean; folder?: string; updated_at?: string; last_message_at?: string;
};

export default function Sessions() {
  const nav = useNavigate();
  const [sessions, setSessions] = useState<Session[]>([]);
  const [archived, setArchived] = useState(false);
  const [q, setQ] = useState("");

  const load = () => {
    const url = archived ? `/api/sessions/archived?search=${encodeURIComponent(q)}` : "/api/sessions";
    return get(url).then((d) => setSessions(Array.isArray(d) ? d : d.sessions || [])).catch(() => setSessions([]));
  };
  useEffect(() => { load(); }, [archived]);

  const shown = sessions.filter((s) => !q.trim() || (s.name || "").toLowerCase().includes(q.toLowerCase()));

  async function rename(s: Session) {
    const name = window.prompt("Rename session", s.name || "");
    if (name == null) return;
    await postForm(`/api/session/${s.id}`, { name }, "PATCH"); load();
  }
  async function toggleImportant(s: Session) { await postForm(`/api/session/${s.id}/important`, { important: !s.is_important }); load(); }
  async function archive(s: Session) { await post(`/api/session/${s.id}/${s.archived ? "unarchive" : "archive"}`, {}); load(); }
  async function remove(s: Session) { if (confirm(`Delete "${s.name || s.id}"?`)) { await del(`/api/session/${s.id}`); load(); } }

  return (
    <div className="space-y-6">
      <PageHeader title="Sessions" subtitle="Your chat history — rename, star, archive, export."
        action={<Button onClick={() => nav("/chat")}><MessageSquare className="size-4 mr-1" /> New chat</Button>} />
      <div className="flex flex-wrap items-center gap-2">
        <Input className="max-w-xs" placeholder="Search sessions…" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && load()} />
        <Button variant={archived ? "default" : "outline"} size="sm" onClick={() => setArchived((a) => !a)}>{archived ? "Viewing archived" : "Show archived"}</Button>
      </div>
      <Card>
        <CardHeader><CardTitle className="text-sm">{shown.length} sessions</CardTitle></CardHeader>
        <CardContent className="space-y-1">
          {shown.length === 0 && <p className="text-sm text-muted-foreground">No sessions.</p>}
          {shown.map((s) => (
            <div key={s.id} className="flex items-center gap-3 border-b border-border/50 py-2 last:border-0 text-sm">
              <button className={cn("p-1", s.is_important ? "text-yellow-400" : "text-muted-foreground hover:text-yellow-400")} title="Important" onClick={() => toggleImportant(s)}>
                <Star className="size-4" fill={s.is_important ? "currentColor" : "none"} />
              </button>
              <button className="flex-1 min-w-0 text-left" onClick={() => nav(`/chat?s=${s.id}`)}>
                <div className="font-medium truncate hover:text-primary">{s.name || "(untitled)"}</div>
                <div className="text-xs text-muted-foreground truncate">
                  {[s.model, s.message_count != null && `${s.message_count} msgs`, s.total_tokens && `${s.total_tokens} tok`].filter(Boolean).join(" · ")}
                </div>
              </button>
              <div className="flex items-center gap-1 shrink-0">
                <button className="p-1 text-muted-foreground hover:text-primary" title="Rename" onClick={() => rename(s)}><Pencil className="size-4" /></button>
                <button className="p-1 text-muted-foreground hover:text-primary" title="Export markdown" onClick={() => window.open(`/api/session/${s.id}/export?format=md`, "_blank")}><Download className="size-4" /></button>
                <button className="p-1 text-muted-foreground hover:text-primary" title={s.archived ? "Unarchive" : "Archive"} onClick={() => archive(s)}>{s.archived ? <ArchiveRestore className="size-4" /> : <Archive className="size-4" />}</button>
                <button className="p-1 text-muted-foreground hover:text-destructive" title="Delete" onClick={() => remove(s)}><Trash2 className="size-4" /></button>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
