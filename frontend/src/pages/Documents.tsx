import { useEffect, useState } from "react";
import { PageHeader } from "@/components/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { get, post, put, patch, del } from "@/lib/api";
import { cn } from "@/lib/utils";
import { FileText, Plus, Save, Download, Trash2, History } from "lucide-react";

type Doc = { id: string; title?: string; language?: string; current_content?: string; version_count?: number; updated_at?: string };
const LANGS = ["markdown", "text", "python", "javascript", "typescript", "json", "html", "css", "sql", "bash"];

export default function Documents() {
  const [docs, setDocs] = useState<Doc[]>([]);
  const [search, setSearch] = useState("");
  const [cur, setCur] = useState<Doc | null>(null);
  const [content, setContent] = useState("");
  const [title, setTitle] = useState("");
  const [language, setLanguage] = useState("markdown");
  const [dirty, setDirty] = useState(false);
  const [versions, setVersions] = useState<any[] | null>(null);
  const [status, setStatus] = useState("");

  const load = () => get(`/api/documents/library?sort=recent&limit=100${search ? `&search=${encodeURIComponent(search)}` : ""}`)
    .then((d) => setDocs(d.documents || [])).catch(() => setDocs([]));
  useEffect(() => { load(); }, []);

  async function open(d: Doc) {
    const full = await get(`/api/document/${d.id}`);
    setCur(full); setContent(full.current_content || ""); setTitle(full.title || ""); setLanguage(full.language || "markdown");
    setDirty(false); setVersions(null); setStatus("");
  }
  function newDoc() { setCur({ id: "" } as Doc); setContent(""); setTitle("Untitled"); setLanguage("markdown"); setDirty(true); setVersions(null); }

  async function save() {
    setStatus("saving…");
    try {
      if (cur?.id) {
        await patch(`/api/document/${cur.id}`, { title, language });
        await put(`/api/document/${cur.id}`, { content });
        setStatus("saved");
      } else {
        const d = await post("/api/document", { title, language, content });
        setCur(d); setStatus("created");
      }
      setDirty(false); load();
    } catch (e: any) { setStatus(e.message); }
  }
  async function remove() {
    if (!cur?.id) return setCur(null);
    if (confirm(`Delete "${title}"?`)) { await del(`/api/document/${cur.id}`); setCur(null); load(); }
  }
  async function loadVersions() {
    if (!cur?.id) return;
    const d = await get(`/api/document/${cur.id}/versions`); setVersions(d.versions || []);
  }
  async function restore(num: number) {
    if (!cur?.id) return;
    await post(`/api/document/${cur.id}/restore/${num}`, {});
    open(cur);
  }

  return (
    <div className="space-y-4">
      <PageHeader title="Documents" subtitle="Notes, code, and drafts with version history."
        action={<Button onClick={newDoc}><Plus className="size-4 mr-1" /> New document</Button>} />
      <div className="grid md:grid-cols-[minmax(0,1fr)_minmax(0,2.2fr)] gap-4">
        <Card className="max-h-[72vh] overflow-y-auto">
          <CardContent className="p-2">
            <Input className="mb-2" placeholder="Search…" value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => e.key === "Enter" && load()} />
            {docs.length === 0 && <p className="p-2 text-sm text-muted-foreground">No documents.</p>}
            {docs.map((d) => (
              <button key={d.id} onClick={() => open(d)}
                className={cn("w-full text-left rounded px-2 py-1.5 hover:bg-accent/10", cur?.id === d.id && "bg-primary/10")}>
                <div className="flex items-center gap-2 text-sm"><FileText className="size-3.5 text-muted-foreground shrink-0" /><span className="truncate">{d.title || "(untitled)"}</span></div>
                <div className="text-[11px] text-muted-foreground pl-5">{d.language}{d.version_count ? ` · v${d.version_count}` : ""}</div>
              </button>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-3 space-y-2">
            {!cur ? (
              <div className="grid place-items-center h-64 text-sm text-muted-foreground">Select or create a document.</div>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <Input className="flex-1 min-w-40" placeholder="Title" value={title} onChange={(e) => { setTitle(e.target.value); setDirty(true); }} />
                  <Select value={language} onChange={(e) => { setLanguage(e.target.value); setDirty(true); }} className="w-36">{LANGS.map((l) => <option key={l} value={l}>{l}</option>)}</Select>
                  <Button size="sm" onClick={save} disabled={!dirty && !!cur.id}><Save className="size-4 mr-1" /> Save</Button>
                  <Button size="sm" variant="outline" onClick={loadVersions}><History className="size-4" /></Button>
                  {cur.id && <Button size="sm" variant="outline" onClick={() => window.open(`/api/document/${cur.id}/export-pdf`, "_blank")}><Download className="size-4" /></Button>}
                  {cur.id && <Button size="sm" variant="outline" className="text-destructive" onClick={remove}><Trash2 className="size-4" /></Button>}
                  <span className="text-xs text-muted-foreground">{status}</span>
                </div>
                {versions && (
                  <div className="rounded-md border border-border/60 p-2 text-xs space-y-1 max-h-40 overflow-y-auto">
                    <div className="font-medium uppercase tracking-wide text-muted-foreground">Versions</div>
                    {versions.length === 0 && <div className="text-muted-foreground">No versions.</div>}
                    {versions.map((v) => (
                      <div key={v.version_number} className="flex items-center gap-2">
                        <Badge variant="outline" className="text-[10px]">v{v.version_number}</Badge>
                        <span className="flex-1 truncate text-muted-foreground">{v.summary || v.source || ""}</span>
                        <button className="text-primary hover:underline" onClick={() => restore(v.version_number)}>Restore</button>
                      </div>
                    ))}
                  </div>
                )}
                <Textarea value={content} onChange={(e) => { setContent(e.target.value); setDirty(true); }}
                  className="min-h-[55vh] font-mono text-[13px] leading-relaxed" placeholder="Start writing…" spellCheck={false} />
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
