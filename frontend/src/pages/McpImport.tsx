import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { get, post } from "@/lib/api";
import { PageHeader } from "@/components/PageHeader";

export default function McpImport() {
  const [auto, setAuto] = useState(false);
  const [sources, setSources] = useState<any[]>([]);
  const [servers, setServers] = useState<any[]>([]);
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [overwrite, setOverwrite] = useState(false);
  const [msg, setMsg] = useState("");

  async function scan() {
    const d = await get("/api/mcp/import/discover");
    setSources(d.sources || []);
    setServers(d.servers || []);
    const init: Record<string, boolean> = {};
    (d.servers || []).forEach((s: any) => { init[s.name] = !s.exists; });
    setPicked(init);
  }
  useEffect(() => {
    get("/api/auth/settings").then((s) => setAuto(!!s.mcp_auto_import)).catch(() => {});
    scan();
  }, []);

  async function toggleAuto(v: boolean) {
    setAuto(v);
    try { await post("/api/auth/settings", { mcp_auto_import: v }); }
    catch { setAuto(!v); }
  }
  async function doImport() {
    const names = servers.filter((s) => picked[s.name]).map((s) => s.name);
    if (!names.length) { setMsg("Nothing selected."); return; }
    setMsg("importing…");
    try {
      const r = await post("/api/mcp/import", { names, overwrite });
      const parts = [];
      if (r.added.length) parts.push(`added ${r.added.length}`);
      if (r.updated.length) parts.push(`updated ${r.updated.length}`);
      if (r.skipped.length) parts.push(`skipped ${r.skipped.length}`);
      if (r.connected.length) parts.push(`connected ${r.connected.length}`);
      setMsg("Done: " + parts.join(", "));
      scan();
    } catch (e: any) { setMsg(e.message); }
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Import MCP servers" subtitle="Pull MCP servers from Claude, Codex, Cursor, Windsurf, VS Code." />
      <Card>
        <CardHeader><CardTitle className="text-sm">On launch</CardTitle></CardHeader>
        <CardContent>
          <Label className="flex items-center gap-2 cursor-pointer">
            <Checkbox checked={auto} onChange={(e) => toggleAuto(e.target.checked)} /> Auto-import on launch
          </Label>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle className="text-sm">Sources</CardTitle></CardHeader>
        <CardContent className="space-y-1 text-sm">
          {sources.map((s) => (
            <div key={s.id} className="flex items-center gap-2">
              <span className={`size-2 rounded-full ${s.exists ? "bg-emerald-500" : "bg-muted-foreground/40"}`} />
              <b>{s.label}</b> <span className="text-xs text-muted-foreground">{s.exists ? "found" : "not found"} · {s.path}</span>
            </div>
          ))}
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <CardTitle className="text-sm">Discovered servers</CardTitle>
          <Button variant="outline" size="sm" onClick={scan}>rescan</Button>
        </CardHeader>
        <CardContent className="space-y-2">
          {servers.length === 0 && <p className="text-sm text-muted-foreground">No MCP servers found in those configs.</p>}
          {servers.map((s) => (
            <label key={s.name} className="flex items-center gap-3 border-b py-2 last:border-0 text-sm cursor-pointer">
              <Checkbox checked={!!picked[s.name]} onChange={(e) => setPicked((p) => ({ ...p, [s.name]: e.target.checked }))} />
              <div className="flex-1">
                <b>{s.name}</b> <Badge variant="secondary">{s.transport}</Badge> {s.exists && <Badge variant="warning">already added</Badge>}
                <div className="text-xs text-muted-foreground">{s.transport === "stdio" ? `${s.command || ""} ${(s.args || []).join(" ")}` : s.url} · {[s.source].concat(s.also_in || []).join(", ")}</div>
              </div>
            </label>
          ))}
          <div className="flex items-center gap-3 pt-2">
            <Button onClick={doImport}>Import selected</Button>
            <Label className="flex items-center gap-2 cursor-pointer text-muted-foreground">
              <Checkbox checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} /> overwrite existing
            </Label>
          </div>
          {msg && <p className="text-sm text-muted-foreground">{msg}</p>}
        </CardContent>
      </Card>
    </div>
  );
}
