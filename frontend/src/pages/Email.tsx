import { useEffect, useState } from "react";
import { PageHeader } from "@/components/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Dialog } from "@/components/ui/dialog";
import { get, post, del } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Mail, RefreshCw, Archive, Trash2, Reply, Sparkles, FileText, Paperclip, Pencil } from "lucide-react";

type Row = {
  uid: string; subject?: string; from_name?: string; from_address?: string;
  date_display?: string; is_read?: boolean; is_answered?: boolean; has_attachments?: boolean; tags?: string[];
};
type Full = Row & { to?: string; cc?: string; date?: string; body?: string; body_html?: string; attachments?: any[]; cached_summary?: string };
type Draft = { to: string; cc?: string; subject: string; body: string; in_reply_to?: string };

export default function Email() {
  const [accounts, setAccounts] = useState<any[]>([]);
  const [accountId, setAccountId] = useState("");
  const [folders, setFolders] = useState<string[]>(["INBOX"]);
  const [folder, setFolder] = useState("INBOX");
  const [filter, setFilter] = useState("all");
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [open, setOpen] = useState<Full | null>(null);
  const [loading, setLoading] = useState(false);
  const [compose, setCompose] = useState<Draft | null>(null);
  const [aiBusy, setAiBusy] = useState("");

  const acctQS = accountId ? `&account_id=${accountId}` : "";

  useEffect(() => {
    get("/api/email/accounts").then((d) => {
      const acc = d.accounts || [];
      setAccounts(acc);
      const def = acc.find((a: any) => a.is_default) || acc[0];
      if (def) setAccountId(String(def.id));
    }).catch(() => {});
  }, []);
  useEffect(() => {
    if (accounts.length === 0 && accountId === "") return;
    get(`/api/email/folders?account_id=${accountId}`).then((d) => setFolders(d.folders || ["INBOX"])).catch(() => {});
  }, [accountId]);
  useEffect(() => { loadList(); }, [accountId, folder, filter]);

  async function loadList() {
    setLoading(true); setOpen(null);
    try {
      const url = q.trim()
        ? `/api/email/search?q=${encodeURIComponent(q)}&folder=${encodeURIComponent(folder)}${acctQS}`
        : `/api/email/list?folder=${encodeURIComponent(folder)}&filter=${filter}&limit=50${acctQS}`;
      const d = await get(url);
      setRows(d.emails || []);
    } catch { setRows([]); } finally { setLoading(false); }
  }

  async function read(r: Row) {
    setOpen({ ...r });
    try {
      const d = await get(`/api/email/read/${r.uid}?folder=${encodeURIComponent(folder)}${acctQS}`);
      setOpen(d);
      if (!r.is_read) { post(`/api/email/mark-read/${r.uid}?folder=${encodeURIComponent(folder)}${acctQS}`).then(loadList).catch(() => {}); }
    } catch { /* */ }
  }
  async function archive(r: Row) { await post(`/api/email/archive/${r.uid}?folder=${encodeURIComponent(folder)}${acctQS}`); setOpen(null); loadList(); }
  async function remove(r: Row) { await del(`/api/email/delete/${r.uid}?folder=${encodeURIComponent(folder)}${acctQS}`); setOpen(null); loadList(); }

  async function aiReply() {
    if (!open) return;
    setAiBusy("reply");
    try {
      const d = await post("/api/email/ai-reply", { uid: open.uid, folder, account_id: accountId || undefined });
      setCompose({ to: open.from_address || "", subject: `Re: ${open.subject || ""}`, body: d.reply || "", in_reply_to: open.uid });
    } catch { /* */ } finally { setAiBusy(""); }
  }
  async function summarize() {
    if (!open) return;
    setAiBusy("sum");
    try { const d = await post("/api/email/summarize", { uid: open.uid, folder, account_id: accountId || undefined }); setOpen({ ...open, cached_summary: d.summary }); }
    catch { /* */ } finally { setAiBusy(""); }
  }

  return (
    <div className="space-y-4">
      <PageHeader title="Email" subtitle="Unified inbox across your accounts."
        action={<Button onClick={() => setCompose({ to: "", subject: "", body: "" })}><Pencil className="size-4 mr-1" /> Compose</Button>} />
      <div className="flex flex-wrap items-center gap-2">
        {accounts.length > 1 && (
          <Select value={accountId} onChange={(e) => setAccountId(e.target.value)} className="w-48">
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.account_name || a.from_address}</option>)}
          </Select>
        )}
        <Select value={folder} onChange={(e) => setFolder(e.target.value)} className="w-40">{folders.map((f) => <option key={f} value={f}>{f}</option>)}</Select>
        <Select value={filter} onChange={(e) => setFilter(e.target.value)} className="w-36">
          <option value="all">All</option><option value="unread">Unread</option><option value="favorites">Favorites</option><option value="unanswered">Unanswered</option>
        </Select>
        <Input className="w-56" placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && loadList()} />
        <Button variant="outline" size="icon" onClick={loadList} title="Refresh"><RefreshCw className={cn("size-4", loading && "animate-spin")} /></Button>
      </div>

      <div className="grid md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-4">
        <Card className="max-h-[70vh] overflow-y-auto">
          <CardContent className="p-0">
            {accounts.length === 0 && <p className="p-4 text-sm text-muted-foreground">No email account configured. Add one in Settings → Email.</p>}
            {accounts.length > 0 && rows.length === 0 && !loading && <p className="p-4 text-sm text-muted-foreground">No messages.</p>}
            {rows.map((r) => (
              <button key={r.uid} onClick={() => read(r)}
                className={cn("w-full text-left border-b border-border/50 px-3 py-2 hover:bg-accent/10", open?.uid === r.uid && "bg-primary/10", !r.is_read && "font-medium")}>
                <div className="flex items-center gap-2">
                  {!r.is_read && <span className="size-2 rounded-full bg-primary shrink-0" />}
                  <span className="truncate text-sm flex-1">{r.from_name || r.from_address || "(unknown)"}</span>
                  {r.has_attachments && <Paperclip className="size-3 text-muted-foreground" />}
                  <span className="text-[11px] text-muted-foreground shrink-0">{r.date_display}</span>
                </div>
                <div className="truncate text-sm text-muted-foreground">{r.subject || "(no subject)"}</div>
              </button>
            ))}
          </CardContent>
        </Card>

        <Card className="max-h-[70vh] overflow-y-auto">
          <CardContent className="p-4">
            {!open && <div className="grid place-items-center h-48 text-sm text-muted-foreground"><Mail className="size-8 mb-2 opacity-40" /></div>}
            {open && (
              <div className="space-y-3">
                <div>
                  <h2 className="text-lg font-semibold">{open.subject || "(no subject)"}</h2>
                  <div className="text-xs text-muted-foreground">{open.from_name} &lt;{open.from_address}&gt; · {open.date}</div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onClick={() => setCompose({ to: open.from_address || "", subject: `Re: ${open.subject || ""}`, body: "", in_reply_to: open.uid })}><Reply className="size-4 mr-1" /> Reply</Button>
                  <Button size="sm" variant="outline" onClick={aiReply} disabled={!!aiBusy}><Sparkles className="size-4 mr-1" /> {aiBusy === "reply" ? "…" : "AI reply"}</Button>
                  <Button size="sm" variant="outline" onClick={summarize} disabled={!!aiBusy}><FileText className="size-4 mr-1" /> {aiBusy === "sum" ? "…" : "Summarize"}</Button>
                  <Button size="sm" variant="outline" onClick={() => archive(open)}><Archive className="size-4 mr-1" /> Archive</Button>
                  <Button size="sm" variant="outline" className="text-destructive" onClick={() => remove(open)}><Trash2 className="size-4 mr-1" /> Delete</Button>
                </div>
                {open.cached_summary && <div className="rounded-md border-l-2 border-primary bg-muted/40 px-3 py-2 text-sm"><b>Summary:</b> {open.cached_summary}</div>}
                {open.attachments && open.attachments.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {open.attachments.map((a: any, i: number) => (
                      <a key={i} href={`/api/email/attachment/${open.uid}/${a.index ?? i}?folder=${encodeURIComponent(folder)}${acctQS}`} target="_blank" rel="noreferrer"
                        className="text-xs rounded border border-border/60 px-2 py-1 hover:gc-glow"><Paperclip className="inline size-3 mr-1" />{a.filename}</a>
                    ))}
                  </div>
                )}
                {open.body_html
                  ? <div className="prose-email max-w-none text-sm overflow-x-auto rounded-md border border-border/40 p-3 bg-background/40" dangerouslySetInnerHTML={{ __html: open.body_html }} />
                  : <pre className="whitespace-pre-wrap text-sm font-sans">{open.body}</pre>}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {compose && <Compose draft={compose} accountId={accountId} folder={folder} onClose={() => setCompose(null)} onSent={() => { setCompose(null); loadList(); }} />}
    </div>
  );
}

function Compose({ draft, accountId, onClose, onSent }: { draft: Draft; accountId: string; folder: string; onClose: () => void; onSent: () => void }) {
  const [f, setF] = useState<Draft>({ ...draft });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const upd = (k: keyof Draft, v: string) => setF((p) => ({ ...p, [k]: v }));
  async function send() {
    setBusy(true); setErr("");
    try {
      await post("/api/email/send", { ...f, account_id: accountId || undefined });
      onSent();
    } catch (e: any) { setErr(e.message); setBusy(false); }
  }
  return (
    <Dialog open onClose={onClose} title="Compose" className="max-w-2xl"
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={send} disabled={busy || !f.to || !f.subject}>{busy ? "Sending…" : "Send"}</Button></>}>
      <Input placeholder="To" value={f.to} onChange={(e) => upd("to", e.target.value)} />
      <Input placeholder="Cc (optional)" value={f.cc || ""} onChange={(e) => upd("cc", e.target.value)} />
      <Input placeholder="Subject" value={f.subject} onChange={(e) => upd("subject", e.target.value)} />
      <Textarea placeholder="Message…" value={f.body} onChange={(e) => upd("body", e.target.value)} className="min-h-48" />
      {err && <p className="text-sm text-destructive">{err}</p>}
    </Dialog>
  );
}
