import { useEffect, useState } from "react";
import { PageHeader } from "@/components/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog } from "@/components/ui/dialog";
import { get, post, put, del, postForm } from "@/lib/api";
import { Plus, Trash2, RefreshCw, Zap } from "lucide-react";
import { ThemeEditor } from "@/components/ThemeEditor";

export default function Settings() {
  return (
    <div className="space-y-6">
      <PageHeader title="Settings" subtitle="Models, accounts, connections, and app configuration." />
      <Tabs defaultValue="models">
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="models">Models</TabsTrigger>
          <TabsTrigger value="appearance">Appearance</TabsTrigger>
          <TabsTrigger value="email">Email</TabsTrigger>
          <TabsTrigger value="connections">Connections</TabsTrigger>
          <TabsTrigger value="mcp">MCP</TabsTrigger>
          <TabsTrigger value="account">Account</TabsTrigger>
        </TabsList>
        <TabsContent value="models"><ModelsTab /></TabsContent>
        <TabsContent value="appearance"><ThemeEditor /></TabsContent>
        <TabsContent value="email"><EmailAccountsTab /></TabsContent>
        <TabsContent value="connections"><ConnectionsTab /></TabsContent>
        <TabsContent value="mcp"><McpTab /></TabsContent>
        <TabsContent value="account"><AccountTab /></TabsContent>
      </Tabs>
    </div>
  );
}

/* ───────────────────────── Models ───────────────────────── */
function ModelsTab() {
  const [eps, setEps] = useState<any[]>([]);
  const [adding, setAdding] = useState(false);
  const [probing, setProbing] = useState("");
  const load = () => get("/api/model-endpoints").then((d) => setEps(Array.isArray(d) ? d : d.endpoints || [])).catch(() => setEps([]));
  useEffect(() => { load(); }, []);

  async function probe(ep: any) {
    setProbing(ep.id);
    try {
      const res = await fetch(`/api/model-endpoints/${ep.id}/probe`, { credentials: "same-origin" });
      const reader = res.body?.getReader();
      if (reader) { const dec = new TextDecoder(); while (true) { const { done } = await reader.read(); if (done) break; } }
    } catch { /* */ } finally { setProbing(""); load(); }
  }
  async function toggle(ep: any) { await postForm(`/api/model-endpoints/${ep.id}`, { is_enabled: !ep.is_enabled }, "PATCH"); load(); }
  async function remove(ep: any) { if (confirm(`Remove endpoint "${ep.name}"?`)) { await del(`/api/model-endpoints/${ep.id}`); load(); } }

  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle className="text-sm">Model endpoints</CardTitle>
        <Button size="sm" onClick={() => setAdding(true)}><Plus className="size-4 mr-1" /> Add</Button>
      </CardHeader>
      <CardContent className="space-y-2">
        {eps.length === 0 && <p className="text-sm text-muted-foreground">No endpoints. Add an OpenAI-compatible base URL.</p>}
        {eps.map((ep) => (
          <div key={ep.id} className="flex items-center gap-3 border-b border-border/50 py-2 last:border-0 text-sm">
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-medium truncate">{ep.name}</span>
                {ep.online ? <Badge className="text-[10px]">online</Badge> : <Badge variant="secondary" className="text-[10px]">offline</Badge>}
                {ep.has_key && <Badge variant="outline" className="text-[10px]">key</Badge>}
              </div>
              <div className="text-xs text-muted-foreground truncate">{ep.base_url} · {(ep.models || []).length} models</div>
            </div>
            <button className="p-1 text-muted-foreground hover:text-primary" title="Probe" onClick={() => probe(ep)}><Zap className={probing === ep.id ? "size-4 animate-pulse" : "size-4"} /></button>
            <label className="text-xs flex items-center gap-1"><Checkbox checked={!!ep.is_enabled} onChange={() => toggle(ep)} /> on</label>
            <button className="p-1 text-muted-foreground hover:text-destructive" title="Remove" onClick={() => remove(ep)}><Trash2 className="size-4" /></button>
          </div>
        ))}
      </CardContent>
      {adding && <AddEndpoint onClose={() => setAdding(false)} onSaved={() => { setAdding(false); load(); }} />}
    </Card>
  );
}

function AddEndpoint({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ name: "", base_url: "", api_key: "", model_type: "chat", supports_tools: true });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  async function save() {
    setBusy(true); setErr("");
    try { await postForm("/api/model-endpoints", { ...f, skip_probe: "false" }); onSaved(); }
    catch (e: any) { setErr(e.message); setBusy(false); }
  }
  return (
    <Dialog open onClose={onClose} title="Add model endpoint"
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={busy || !f.base_url}>{busy ? "Adding…" : "Add"}</Button></>}>
      <Input placeholder="Name (e.g. Local llama.cpp)" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
      <Input placeholder="Base URL (e.g. http://localhost:8080/v1)" value={f.base_url} onChange={(e) => setF({ ...f, base_url: e.target.value })} />
      <Input placeholder="API key (optional)" type="password" value={f.api_key} onChange={(e) => setF({ ...f, api_key: e.target.value })} />
      <div className="flex items-center gap-3">
        <Select value={f.model_type} onChange={(e) => setF({ ...f, model_type: e.target.value })} className="w-40">
          <option value="chat">Chat</option><option value="embedding">Embedding</option><option value="image">Image</option>
        </Select>
        <label className="text-sm flex items-center gap-2"><Checkbox checked={f.supports_tools} onChange={(e) => setF({ ...f, supports_tools: (e.target as HTMLInputElement).checked })} /> Supports tools</label>
      </div>
      {err && <p className="text-sm text-destructive">{err}</p>}
    </Dialog>
  );
}

/* ───────────────────────── Email accounts ───────────────────────── */
const BLANK_ACCT = { account_name: "", from_address: "", imap_host: "", imap_port: 993, imap_user: "", imap_password: "", smtp_host: "", smtp_port: 587, smtp_user: "", smtp_password: "", is_default: false };
function EmailAccountsTab() {
  const [accts, setAccts] = useState<any[]>([]);
  const [editing, setEditing] = useState<any | null>(null);
  const load = () => get("/api/email/accounts").then((d) => setAccts(d.accounts || [])).catch(() => setAccts([]));
  useEffect(() => { load(); }, []);
  async function remove(a: any) { if (confirm(`Remove ${a.account_name || a.from_address}?`)) { await del(`/api/email/accounts/${a.id}`); load(); } }
  async function setDefault(a: any) { await post(`/api/email/accounts/${a.id}/set-default`, {}); load(); }
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle className="text-sm">Email accounts</CardTitle>
        <Button size="sm" onClick={() => setEditing({ ...BLANK_ACCT })}><Plus className="size-4 mr-1" /> Add</Button>
      </CardHeader>
      <CardContent className="space-y-2">
        {accts.length === 0 && <p className="text-sm text-muted-foreground">No email accounts.</p>}
        {accts.map((a) => (
          <div key={a.id} className="flex items-center gap-3 border-b border-border/50 py-2 last:border-0 text-sm">
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2"><span className="font-medium truncate">{a.account_name || a.from_address}</span>{a.is_default && <Badge className="text-[10px]">default</Badge>}</div>
              <div className="text-xs text-muted-foreground truncate">{a.imap_user} @ {a.imap_host}</div>
            </div>
            {!a.is_default && <Button size="sm" variant="ghost" onClick={() => setDefault(a)}>Make default</Button>}
            <Button size="sm" variant="ghost" onClick={() => setEditing(a)}>Edit</Button>
            <button className="p-1 text-muted-foreground hover:text-destructive" onClick={() => remove(a)}><Trash2 className="size-4" /></button>
          </div>
        ))}
      </CardContent>
      {editing && <AccountEditor acct={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
    </Card>
  );
}
function AccountEditor({ acct, onClose, onSaved }: { acct: any; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState<any>({ ...acct });
  const [busy, setBusy] = useState(false);
  const [test, setTest] = useState("");
  const upd = (k: string, v: any) => setF((p: any) => ({ ...p, [k]: v }));
  async function save() {
    setBusy(true);
    try { if (acct.id) await put(`/api/email/accounts/${acct.id}`, f); else await post("/api/email/accounts", f); onSaved(); }
    finally { setBusy(false); }
  }
  async function runTest() {
    setTest("testing…");
    try { const r = await post("/api/email/accounts/test", f); setTest(r.ok ? "✓ connection ok" : `✗ ${r.error || "failed"}`); }
    catch (e: any) { setTest(`✗ ${e.message}`); }
  }
  return (
    <Dialog open onClose={onClose} title={acct.id ? "Edit account" : "Add account"} className="max-w-2xl"
      footer={<><Button variant="outline" onClick={runTest}>Test</Button><span className="text-xs text-muted-foreground self-center mr-auto">{test}</span>
        <Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={busy}>{busy ? "Saving…" : "Save"}</Button></>}>
      <div className="grid grid-cols-2 gap-2">
        <Input placeholder="Account name" value={f.account_name || ""} onChange={(e) => upd("account_name", e.target.value)} />
        <Input placeholder="From address" value={f.from_address || ""} onChange={(e) => upd("from_address", e.target.value)} />
        <Input placeholder="IMAP host" value={f.imap_host || ""} onChange={(e) => upd("imap_host", e.target.value)} />
        <Input placeholder="IMAP port" type="number" value={f.imap_port || 993} onChange={(e) => upd("imap_port", +e.target.value)} />
        <Input placeholder="IMAP user" value={f.imap_user || ""} onChange={(e) => upd("imap_user", e.target.value)} />
        <Input placeholder="IMAP password" type="password" value={f.imap_password || ""} onChange={(e) => upd("imap_password", e.target.value)} />
        <Input placeholder="SMTP host" value={f.smtp_host || ""} onChange={(e) => upd("smtp_host", e.target.value)} />
        <Input placeholder="SMTP port" type="number" value={f.smtp_port || 587} onChange={(e) => upd("smtp_port", +e.target.value)} />
        <Input placeholder="SMTP user" value={f.smtp_user || ""} onChange={(e) => upd("smtp_user", e.target.value)} />
        <Input placeholder="SMTP password" type="password" value={f.smtp_password || ""} onChange={(e) => upd("smtp_password", e.target.value)} />
      </div>
      <label className="text-sm flex items-center gap-2"><Checkbox checked={!!f.is_default} onChange={(e) => upd("is_default", (e.target as HTMLInputElement).checked)} /> Default account</label>
    </Dialog>
  );
}

/* ───────────────────────── Connections (CalDAV/CardDAV) ───────────────────────── */
function ConnectionsTab() {
  const [cal, setCal] = useState({ url: "", username: "", password: "" });
  const [card, setCard] = useState({ carddav_url: "", carddav_username: "", carddav_password: "" });
  const [msg, setMsg] = useState("");
  useEffect(() => {
    get("/api/calendar/config").then((d) => setCal({ url: d.url || "", username: d.username || "", password: "" })).catch(() => {});
    get("/api/contacts/config").then((d) => setCard({ carddav_url: d.url || d.carddav_url || "", carddav_username: d.username || d.carddav_username || "", carddav_password: "" })).catch(() => {});
  }, []);
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader><CardTitle className="text-sm">Calendar (CalDAV)</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          <Input placeholder="CalDAV URL" value={cal.url} onChange={(e) => setCal({ ...cal, url: e.target.value })} />
          <Input placeholder="Username" value={cal.username} onChange={(e) => setCal({ ...cal, username: e.target.value })} />
          <Input placeholder="Password" type="password" value={cal.password} onChange={(e) => setCal({ ...cal, password: e.target.value })} />
          <div className="flex gap-2">
            <Button size="sm" onClick={async () => { await post("/api/calendar/config", cal); setMsg("calendar saved"); }}>Save</Button>
            <Button size="sm" variant="outline" onClick={async () => { const r = await post("/api/calendar/test", cal); setMsg(r.ok ? "calendar ✓" : `calendar ✗ ${r.error || ""}`); }}>Test</Button>
            <Button size="sm" variant="outline" onClick={async () => { const r = await post("/api/calendar/sync", {}); setMsg(`synced ${r.events ?? 0} events`); }}><RefreshCw className="size-4 mr-1" /> Sync</Button>
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle className="text-sm">Contacts (CardDAV)</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          <Input placeholder="CardDAV URL" value={card.carddav_url} onChange={(e) => setCard({ ...card, carddav_url: e.target.value })} />
          <Input placeholder="Username" value={card.carddav_username} onChange={(e) => setCard({ ...card, carddav_username: e.target.value })} />
          <Input placeholder="Password" type="password" value={card.carddav_password} onChange={(e) => setCard({ ...card, carddav_password: e.target.value })} />
          <Button size="sm" onClick={async () => { await put("/api/contacts/config", card); setMsg("contacts saved"); }}>Save</Button>
        </CardContent>
      </Card>
      {msg && <p className="text-sm text-muted-foreground">{msg}</p>}
    </div>
  );
}

/* ───────────────────────── MCP servers ───────────────────────── */
function McpTab() {
  const [servers, setServers] = useState<any[]>([]);
  const load = () => get("/api/mcp/servers").then((d) => setServers(Array.isArray(d) ? d : d.servers || [])).catch(() => setServers([]));
  useEffect(() => { load(); }, []);
  async function reconnect(s: any) { await post(`/api/mcp/servers/${s.id}/reconnect`, {}); load(); }
  async function remove(s: any) { if (confirm(`Remove MCP server "${s.name}"?`)) { await del(`/api/mcp/servers/${s.id}`); load(); } }
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle className="text-sm">MCP servers</CardTitle>
        <a href="/app/mcp-import" className="text-xs text-primary hover:underline">Import from Claude/Codex →</a>
      </CardHeader>
      <CardContent className="space-y-2">
        {servers.length === 0 && <p className="text-sm text-muted-foreground">No MCP servers. Use MCP import to add some.</p>}
        {servers.map((s) => (
          <div key={s.id} className="flex items-center gap-3 border-b border-border/50 py-2 last:border-0 text-sm">
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2"><span className="font-medium truncate">{s.name}</span>
                <Badge variant={s.status === "connected" ? "default" : "secondary"} className="text-[10px]">{s.status || "—"}</Badge>
                {!!(s.tools?.length) && <span className="text-xs text-muted-foreground">{s.tools.length} tools</span>}
              </div>
            </div>
            <button className="p-1 text-muted-foreground hover:text-primary" title="Reconnect" onClick={() => reconnect(s)}><RefreshCw className="size-4" /></button>
            <button className="p-1 text-muted-foreground hover:text-destructive" title="Remove" onClick={() => remove(s)}><Trash2 className="size-4" /></button>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

/* ───────────────────────── Account ───────────────────────── */
function AccountTab() {
  const [status, setStatus] = useState<any>(null);
  const [pw, setPw] = useState({ old_password: "", new_password: "" });
  const [msg, setMsg] = useState("");
  useEffect(() => { get("/api/auth/status").then(setStatus).catch(() => {}); }, []);
  async function changePw() {
    setMsg("");
    try { await post("/api/auth/change-password", pw); setMsg("password changed"); setPw({ old_password: "", new_password: "" }); }
    catch (e: any) { setMsg(e.message); }
  }
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader><CardTitle className="text-sm">Account</CardTitle></CardHeader>
        <CardContent className="space-y-2 text-sm">
          <div>Signed in as <b>{status?.user || status?.username || "—"}</b>{status?.is_admin && <Badge className="ml-2 text-[10px]">admin</Badge>}</div>
          {status?.passwordless && <p className="text-xs text-muted-foreground">Passwordless mode is on — no password to change.</p>}
        </CardContent>
      </Card>
      {!status?.passwordless && (
        <Card>
          <CardHeader><CardTitle className="text-sm">Change password</CardTitle></CardHeader>
          <CardContent className="space-y-2 max-w-sm">
            <Input placeholder="Current password" type="password" value={pw.old_password} onChange={(e) => setPw({ ...pw, old_password: e.target.value })} />
            <Input placeholder="New password" type="password" value={pw.new_password} onChange={(e) => setPw({ ...pw, new_password: e.target.value })} />
            <Button size="sm" onClick={changePw} disabled={!pw.old_password || !pw.new_password}>Update</Button>
            {msg && <p className="text-xs text-muted-foreground">{msg}</p>}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
