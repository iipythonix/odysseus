import { useEffect, useRef, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { get, post, del } from "@/lib/api";
import { streamSSE } from "@/lib/sse";
import { PageHeader } from "@/components/PageHeader";

type Line = { cls: string; text: string };

export default function Acp() {
  const [agents, setAgents] = useState<any[]>([]);
  const [name, setName] = useState("");
  const [cmd, setCmd] = useState("");
  const [perm, setPerm] = useState("allow");
  const [aMsg, setAMsg] = useState("");

  const [agentId, setAgentId] = useState("");
  const [token, setToken] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [msg, setMsg] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [sending, setSending] = useState(false);
  const transcriptRef = useRef<HTMLDivElement>(null);

  const load = () => get("/api/acp/agents").then((d) => { setAgents(d.agents || []); if (!agentId && d.agents?.[0]) setAgentId(d.agents[0].id); });
  useEffect(() => { load(); }, []);
  useEffect(() => { transcriptRef.current?.scrollTo(0, transcriptRef.current.scrollHeight); }, [lines]);

  async function probe(id: string) {
    try { const r = await post(`/api/acp/agents/${id}/probe`); alert(r.ok ? `${id} OK\n${r.agent_info?.title || r.agent_info?.name} v${r.agent_info?.version}\nprotocol v${r.protocol_version}` : `${id} failed:\n${r.error}`); }
    catch (e: any) { alert(e.message); }
  }
  function push(cls: string, text: string) { setLines((l) => [...l, { cls, text }]); }

  async function startSession() {
    setStatus("starting agent…");
    try {
      const r = await post("/api/acp/sessions", { agent_id: agentId });
      setToken(r.token);
      setStatus(`session ${r.token.slice(0, 6)} · ${r.agent_info?.name || ""}`);
      setLines([]);
    } catch (e: any) { setStatus(e.message); }
  }
  async function send() {
    if (!token || sending || !msg.trim()) return;
    const text = msg.trim();
    setSending(true); setMsg("");
    push("you", "› " + text);
    let msgLineIdx = -1;
    try {
      await streamSSE(`/api/acp/sessions/${token}/prompt`, { message: text }, (ev) => {
        if (ev.update) {
          const u = ev.update, t = u.sessionUpdate;
          if (t === "plan") push("plan", "📋 " + (u.entries || []).map((e: any) => e.content).join(" · "));
          else if (t === "agent_thought_chunk") push("thought", "💭 " + (u.content?.text || ""));
          else if (t === "tool_call") push("tool", "🔧 " + (u.title || u.toolCallId) + " [" + (u.status || "") + "]");
          else if (t === "tool_call_update") push("tool", "   → " + (u.status || ""));
          else if (t === "agent_message_chunk") {
            setLines((l) => {
              const copy = [...l];
              if (msgLineIdx < 0) { msgLineIdx = copy.length; copy.push({ cls: "msg", text: u.content?.text || "" }); }
              else copy[msgLineIdx] = { cls: "msg", text: copy[msgLineIdx].text + (u.content?.text || "") };
              return copy;
            });
          }
        } else if (ev.done) push("stop", "■ " + (ev.result?.stopReason || "done"));
        else if (ev.error) push("err", "✖ " + ev.error);
      });
    } catch (e: any) { push("err", "✖ " + e.message); }
    finally { setSending(false); }
  }

  const lineColor: Record<string, string> = { you: "text-muted-foreground", thought: "text-muted-foreground italic", msg: "text-foreground whitespace-pre-wrap", tool: "text-amber-500", plan: "text-violet-400", stop: "text-emerald-500", err: "text-destructive" };

  return (
    <div className="space-y-6">
      <PageHeader title="ACP agents" subtitle="Drive coding agents (pi, Claude Code, Gemini) over the Agent Client Protocol." />
      <Card>
        <CardHeader><CardTitle className="text-sm">Agents</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          {agents.map((a) => (
            <div key={a.id} className="flex items-center gap-2 border-b py-2 last:border-0 text-sm">
              <div className="flex-1">
                <b>{a.name}</b> {a.builtin ? <Badge variant="success">preset</Badge> : <Badge variant="secondary">custom</Badge>}
                <div className="text-xs text-muted-foreground truncate">{Array.isArray(a.command) ? a.command.join(" ") : a.command}</div>
              </div>
              <Button variant="ghost" size="sm" onClick={() => probe(a.id)}>probe</Button>
              <Button variant="ghost" size="sm" onClick={async () => { try { const r = await post(`/api/acp/agents/${a.id}/register-endpoint`); alert(`Registered as a chat model (${r.model}).`); } catch (e: any) { alert(e.message); } }}>use in chat</Button>
              {!a.builtin && <Button variant="ghost" size="sm" onClick={async () => { await del(`/api/acp/agents/${a.id}`); load(); }}>delete</Button>}
            </div>
          ))}
          <details className="pt-2">
            <summary className="text-xs text-muted-foreground cursor-pointer">+ Add custom agent</summary>
            <div className="grid sm:grid-cols-2 gap-3 mt-3">
              <div className="space-y-1"><Label>Name</Label><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="My agent" /></div>
              <div className="space-y-1"><Label>Permission</Label><Select value={perm} onChange={(e) => setPerm(e.target.value)}><option value="allow">allow tool calls</option><option value="reject">reject tool calls</option></Select></div>
            </div>
            <div className="space-y-1 mt-3"><Label>Command (argv)</Label><Input value={cmd} onChange={(e) => setCmd(e.target.value)} placeholder="pi --mode rpc" /></div>
            <div className="flex items-center gap-3 mt-3">
              <Button size="sm" onClick={async () => { try { await post("/api/acp/agents", { name: name || "Custom", command: cmd, permission_mode: perm }); setAMsg("Saved."); setName(""); setCmd(""); load(); } catch (e: any) { setAMsg(e.message); } }}>Save agent</Button>
              <span className="text-xs text-muted-foreground">{aMsg}</span>
            </div>
          </details>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-sm">Console</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <div className="flex gap-2 flex-wrap items-end">
            <div className="space-y-1"><Label>Agent</Label>
              <Select value={agentId} onChange={(e) => setAgentId(e.target.value)} className="w-48">
                {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </Select>
            </div>
            <Button onClick={startSession} disabled={!agentId}>Start session</Button>
            {token && <Button variant="outline" onClick={async () => { await del(`/api/acp/sessions/${token}`); setToken(null); setStatus("session ended"); }}>End</Button>}
            <span className="text-xs text-muted-foreground">{status}</span>
          </div>
          <div className="flex gap-2">
            <Input placeholder="Ask the agent to do something…" value={msg} onChange={(e) => setMsg(e.target.value)} onKeyDown={(e) => e.key === "Enter" && send()} disabled={!token} />
            <Button onClick={send} disabled={!token || sending}>Send</Button>
          </div>
          {lines.length > 0 && (
            <div ref={transcriptRef} className="bg-black/40 rounded-lg border p-3 max-h-[360px] overflow-auto text-sm space-y-1 font-mono">
              {lines.map((l, i) => <div key={i} className={lineColor[l.cls] || ""}>{l.text}</div>)}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
