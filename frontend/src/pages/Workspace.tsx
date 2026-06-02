import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { get, post, del } from "@/lib/api";

const fmt = (n: number) => (n || 0).toLocaleString();

function Usage() {
  const [u, setU] = useState<any>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    get("/api/usage").then(setU).catch((e) => setErr(e.message));
  }, []);
  if (err) return <p className="text-sm text-destructive">{err}</p>;
  if (!u) return <p className="text-sm text-muted-foreground">Loading…</p>;
  const stats = [
    ["Input tokens", fmt(u.totals.input)],
    ["Output tokens", fmt(u.totals.output)],
    ["Sessions", fmt(u.totals.sessions)],
    ["Messages", fmt(u.totals.messages)],
    ["Est. cost", u.pricing_configured ? `$${u.totals.cost}` : "—"],
  ];
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        {stats.map(([l, v]) => (
          <Card key={l}>
            <CardContent className="p-4">
              <div className="text-2xl font-semibold">{v}</div>
              <div className="text-xs text-muted-foreground">{l}</div>
            </CardContent>
          </Card>
        ))}
      </div>
      <Card>
        <CardHeader><CardTitle className="text-sm">By model</CardTitle></CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow><TableHead>Model</TableHead><TableHead>In</TableHead><TableHead>Out</TableHead><TableHead>Sessions</TableHead></TableRow>
            </TableHeader>
            <TableBody>
              {(u.by_model || []).map((r: any) => (
                <TableRow key={r.key}>
                  <TableCell className="font-medium">{r.key}</TableCell>
                  <TableCell>{fmt(r.input)}</TableCell>
                  <TableCell>{fmt(r.output)}</TableCell>
                  <TableCell>{r.sessions}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}

function Prompts() {
  const [items, setItems] = useState<any[]>([]);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [id, setId] = useState<string | null>(null);
  const load = () => get("/api/prompts").then((d) => setItems(d.prompts || []));
  useEffect(() => { load(); }, []);
  async function save() {
    await post("/api/prompts", { id, title: title || "Untitled", body });
    setId(null); setTitle(""); setBody(""); load();
  }
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader><CardTitle className="text-sm">New / edit prompt</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <Input placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} />
          <Textarea placeholder="Prompt body. Use {{variables}} for fill-ins." value={body} onChange={(e) => setBody(e.target.value)} />
          <Button size="sm" onClick={save}>Save</Button>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle className="text-sm">Library</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          {items.length === 0 && <p className="text-sm text-muted-foreground">No prompts yet.</p>}
          {items.map((p) => (
            <div key={p.id} className="flex items-center gap-2 border-b py-2 last:border-0">
              <div className="flex-1">
                <div className="font-medium text-sm">{p.title}</div>
                <div className="flex gap-1 mt-1">
                  {(p.variables || []).map((v: string) => <Badge key={v} variant="secondary">{`{{${v}}}`}</Badge>)}
                </div>
              </div>
              <Button variant="ghost" size="sm" onClick={() => { setId(p.id); setTitle(p.title); setBody(p.body); }}>Edit</Button>
              <Button variant="ghost" size="sm" onClick={async () => { await del(`/api/prompts/${p.id}`); load(); }}>Delete</Button>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}

function Notifications() {
  const [items, setItems] = useState<any[]>([]);
  const load = () => get("/api/notifications?unread_only=false").then((d) => setItems(d.notifications || []));
  useEffect(() => { load(); }, []);
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between space-y-0">
        <CardTitle className="text-sm">Notifications</CardTitle>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={async () => { await post("/api/notifications/read"); load(); }}>Mark all read</Button>
          <Button variant="outline" size="sm" onClick={async () => { await post("/api/notifications/test", {}); load(); }}>Send test</Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-2">
        {items.length === 0 && <p className="text-sm text-muted-foreground">No notifications.</p>}
        {items.map((n) => (
          <div key={n.id} className="border-b py-2 last:border-0">
            <div className="text-sm font-medium">{n.title} {!n.read && <Badge variant="warning">new</Badge>}</div>
            <div className="text-xs text-muted-foreground">{n.message}</div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

function Audit() {
  const [rows, setRows] = useState<any[]>([]);
  const [err, setErr] = useState("");
  useEffect(() => {
    get("/api/audit").then((d) => setRows(d.entries || [])).catch((e) => setErr(e.message));
  }, []);
  if (err) return <p className="text-sm text-destructive">{err}</p>;
  return (
    <Card>
      <CardHeader><CardTitle className="text-sm">Audit log</CardTitle></CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow><TableHead>Time</TableHead><TableHead>Action</TableHead><TableHead>User</TableHead><TableHead>Detail</TableHead></TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((e, i) => (
              <TableRow key={i}>
                <TableCell className="text-muted-foreground whitespace-nowrap">{new Date(e.ts * 1000).toLocaleString()}</TableCell>
                <TableCell>{e.action}</TableCell>
                <TableCell>{e.user || "—"}</TableCell>
                <TableCell className="text-muted-foreground">{(e.detail || "").slice(0, 100)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

export default function Workspace() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Workspace</h1>
        <p className="text-sm text-muted-foreground">Usage, prompts, notifications and audit.</p>
      </div>
      <Tabs defaultValue="usage">
        <TabsList>
          <TabsTrigger value="usage">Usage</TabsTrigger>
          <TabsTrigger value="prompts">Prompts</TabsTrigger>
          <TabsTrigger value="notifications">Notifications</TabsTrigger>
          <TabsTrigger value="audit">Audit</TabsTrigger>
        </TabsList>
        <TabsContent value="usage"><Usage /></TabsContent>
        <TabsContent value="prompts"><Prompts /></TabsContent>
        <TabsContent value="notifications"><Notifications /></TabsContent>
        <TabsContent value="audit"><Audit /></TabsContent>
      </Tabs>
    </div>
  );
}
