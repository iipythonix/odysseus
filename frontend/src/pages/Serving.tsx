import { useEffect, useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { get, post } from "@/lib/api";
import { PageHeader } from "@/components/PageHeader";

type Opt = {
  key: string; label: string; type: "bool" | "number" | "select" | "text";
  default: any; flag: string; help?: string; choices?: string[]; skip?: any;
  step?: number; min?: number; max?: number;
};

function defaults(options: Opt[] = []): Record<string, any> {
  return Object.fromEntries((options || []).map((o) => [o.key, o.default]));
}

// Assemble the launch command from the base template + toggle values.
function buildCommand(base: string, options: Opt[] = [], values: Record<string, any> = {}): string {
  const parts = [base];
  for (const o of options || []) {
    const v = values[o.key];
    if (o.type === "bool") {
      if (v) parts.push(o.flag);
    } else {
      const sv = v === undefined || v === null ? "" : String(v).trim();
      if (sv === "" || (o.skip !== undefined && sv === String(o.skip))) continue;
      parts.push(o.flag.replace("{v}", sv));
    }
  }
  return parts.join(" ");
}

export default function Serving() {
  const [presets, setPresets] = useState<any[]>([]);
  const [presetId, setPresetId] = useState("echo");
  const [name, setName] = useState("");
  const [model, setModel] = useState("");
  const [adapter, setAdapter] = useState("");
  const [opts, setOpts] = useState<Record<string, any>>({});
  const [command, setCommand] = useState("");
  const [manualCmd, setManualCmd] = useState(false);
  const [servers, setServers] = useState<any[]>([]);
  const [msg, setMsg] = useState("");

  const cur = useMemo(() => presets.find((p) => p.id === presetId), [presets, presetId]);
  const kind: string = cur?.kind || "echo";
  const options: Opt[] = cur?.options || [];
  const showModel = kind === "hf" || kind === "command";
  const showCommand = kind === "command";

  const list = () => get("/api/serving/servers").then((d) => setServers(d.servers || []));
  useEffect(() => { get("/api/serving/presets").then((d) => setPresets(d.presets || [])); list(); }, []);

  // When the preset changes, reset its toggle values + rebuild the command.
  useEffect(() => {
    if (!cur) return;
    const dv = defaults(cur.options);
    setOpts(dv);
    setManualCmd(false);
    setCommand(cur.command ? buildCommand(cur.command, cur.options, dv) : "");
  }, [presetId, presets]);

  // Live-rebuild the command from toggles unless the user hand-edited it.
  useEffect(() => {
    if (cur?.command && !manualCmd) setCommand(buildCommand(cur.command, options, opts));
  }, [opts]);

  function setOpt(key: string, v: any) { setOpts((s) => ({ ...s, [key]: v })); }

  async function launch() {
    setMsg("launching…");
    try {
      const r = await post("/api/serving/launch", { kind, name, model, adapter: adapter || null, command: command || null });
      setMsg(`Launched ${r.name} at ${r.base_url}${r.endpoint_id ? " (registered as endpoint)" : ""}.`);
      list();
    } catch (e: any) { setMsg(e.message); }
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Model serving" subtitle="Launch OpenAI-compatible servers and register them as endpoints." />
      <Card>
        <CardHeader><CardTitle className="text-sm">Launch a server</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <p className="text-xs text-muted-foreground">{cur?.desc || "The Echo preset needs nothing installed."}</p>
          <div className="grid sm:grid-cols-2 gap-3">
            <div className="space-y-1"><Label>Type</Label>
              <Select value={presetId} onChange={(e) => setPresetId(e.target.value)}>
                {presets.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </Select>
            </div>
            <div className="space-y-1"><Label>Display name</Label><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="my-model" /></div>
            {showModel && <div className="space-y-1"><Label>Model (HF id or path)</Label><Input value={model} onChange={(e) => setModel(e.target.value)} placeholder="Qwen/Qwen2.5-0.5B-Instruct" /></div>}
            {showModel && <div className="space-y-1"><Label>Adapter dir (optional)</Label><Input value={adapter} onChange={(e) => setAdapter(e.target.value)} /></div>}
          </div>

          {options.length > 0 && (
            <div className="rounded-lg border border-border/60 p-3 space-y-3">
              <div className="text-xs uppercase tracking-wider text-muted-foreground">Options</div>
              <div className="grid sm:grid-cols-3 gap-3">
                {options.map((o) => (
                  <div key={o.key} className="space-y-1">
                    {o.type === "bool" ? (
                      <Label className="flex items-center gap-2 cursor-pointer pt-5">
                        <Checkbox checked={!!opts[o.key]} onChange={(e) => setOpt(o.key, e.target.checked)} /> {o.label}
                      </Label>
                    ) : o.type === "select" ? (
                      <>
                        <Label>{o.label}</Label>
                        <Select value={opts[o.key] ?? o.default} onChange={(e) => setOpt(o.key, e.target.value)}>
                          {(o.choices || []).map((c) => <option key={c} value={c}>{c}</option>)}
                        </Select>
                      </>
                    ) : (
                      <>
                        <Label>{o.label}</Label>
                        <Input type="number" step={o.step} min={o.min} max={o.max}
                          value={opts[o.key] ?? ""} onChange={(e) => setOpt(o.key, e.target.value)} placeholder={o.help} />
                      </>
                    )}
                    {o.help && o.type !== "number" && <p className="text-[10px] text-muted-foreground">{o.help}</p>}
                  </div>
                ))}
              </div>
            </div>
          )}

          {showCommand && (
            <details>
              <summary className="text-xs text-muted-foreground cursor-pointer">
                Command {manualCmd && <span className="text-primary">(edited — </span>}{manualCmd && <a href="#" onClick={(e) => { e.preventDefault(); setManualCmd(false); setCommand(buildCommand(cur.command, options, opts)); }} className="text-primary underline">reset to toggles</a>}{manualCmd && <span className="text-primary">)</span>}
              </summary>
              <Input className="mt-2 font-mono text-xs" value={command} onChange={(e) => { setManualCmd(true); setCommand(e.target.value); }} />
              <p className="text-[10px] text-muted-foreground mt-1">{"{model}"} and {"{port}"} are filled in at launch.</p>
            </details>
          )}

          <Button onClick={launch}>Launch</Button>
          {msg && <p className="text-sm text-muted-foreground">{msg}</p>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <CardTitle className="text-sm">Running servers</CardTitle>
          <Button variant="outline" size="sm" onClick={list}>refresh</Button>
        </CardHeader>
        <CardContent className="space-y-2">
          {servers.length === 0 && <p className="text-sm text-muted-foreground">No servers running.</p>}
          {servers.map((s) => (
            <div key={s.id} className="flex items-center gap-3 border-b py-2 last:border-0 text-sm">
              <Badge variant={s.status === "running" ? "success" : "destructive"}>{s.status || "running"}</Badge>
              <div className="flex-1"><b>{s.name}</b> <span className="text-xs text-muted-foreground">{s.base_url}{s.adapter ? " · adapter" : ""}</span></div>
              <Button variant="ghost" size="sm" onClick={async () => { try { alert((await get(`/api/serving/${s.id}/logs`)).log || "(no log)"); } catch (e: any) { alert(e.message); } }}>log</Button>
              <Button variant="ghost" size="sm" onClick={async () => { await post(`/api/serving/${s.id}/stop`); list(); }}>stop</Button>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
