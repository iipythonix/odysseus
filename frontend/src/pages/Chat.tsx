import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { get } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Markdown } from "@/lib/markdown";

type Msg = { role: "user" | "assistant" | "tool"; content: string; streaming?: boolean };
type ModelOpt = { key: string; label: string; endpoint_id?: string; base_url: string; model: string; offline?: boolean };

function deriveBase(url: string): string {
  return (url || "").replace(/\/chat\/completions\/?$/, "").replace(/\/$/, "");
}

export default function Chat() {
  const [models, setModels] = useState<ModelOpt[]>([]);
  const [modelKey, setModelKey] = useState("");
  const [sessions, setSessions] = useState<any[]>([]);
  const [sessionId, setSessionId] = useState<string>("");
  const [mode, setMode] = useState<"chat" | "agent">("chat");
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const threadRef = useRef<HTMLDivElement>(null);

  const curModel = models.find((m) => m.key === modelKey);

  useEffect(() => {
    loadModels(); loadSessions();
    const sid = new URLSearchParams(window.location.search).get("s");
    if (sid) openSession(sid);
  }, []);
  useEffect(() => { threadRef.current?.scrollTo(0, threadRef.current.scrollHeight); }, [messages]);

  async function loadModels() {
    try {
      const d = await get("/api/models");
      const opts: ModelOpt[] = [];
      for (const it of d.items || []) {
        for (const m of it.models || []) {
          opts.push({
            key: `${it.endpoint_id || it.url}|${m}`,
            label: `${it.endpoint_name || it.host || "local"} · ${m}${it.offline ? " (offline)" : ""}`,
            endpoint_id: it.endpoint_id, base_url: deriveBase(it.url), model: m, offline: it.offline,
          });
        }
      }
      setModels(opts);
      try {
        const def = await get("/api/default-chat");
        const match = opts.find((o) => o.model === def.model && (o.endpoint_id === def.endpoint_id || deriveBase(def.endpoint_url) === o.base_url));
        setModelKey(match?.key || opts[0]?.key || "");
      } catch { setModelKey(opts[0]?.key || ""); }
    } catch { /* no endpoints configured */ }
  }
  const loadSessions = () => get("/api/sessions").then((s) => setSessions(s || [])).catch(() => {});

  async function openSession(id: string) {
    setSessionId(id);
    setMessages([]);
    try {
      const h = await get(`/api/history/${id}`);
      setMessages((h.history || []).map((m: any) => ({ role: m.role, content: m.content })));
    } catch { /* */ }
  }
  function newChat() { setSessionId(""); setMessages([]); }

  async function ensureSession(): Promise<string> {
    if (sessionId) return sessionId;
    if (!curModel) throw new Error("Pick a model first (configure one in the Classic UI → Settings if the list is empty).");
    const fd = new FormData();
    fd.append("endpoint_url", curModel.base_url);
    fd.append("model", curModel.model);
    if (curModel.endpoint_id) fd.append("endpoint_id", curModel.endpoint_id);
    fd.append("name", "New chat");
    fd.append("skip_validation", "true");
    const res = await fetch("/api/session", { method: "POST", credentials: "same-origin", body: fd });
    if (!res.ok) throw new Error("could not create session");
    const s = await res.json();
    setSessionId(s.id);
    loadSessions();
    return s.id;
  }

  async function send() {
    const text = input.trim();
    if (!text || busy) return;
    setBusy(true);
    setInput("");
    const append = (t: string) => setMessages((m) => {
      const c = [...m]; const last = c[c.length - 1];
      if (last?.role === "assistant") last.content += t;
      return c;
    });
    setMessages((m) => [...m, { role: "user", content: text }, { role: "assistant", content: "", streaming: true }]);
    try {
      const sid = await ensureSession();
      const fd = new FormData();
      fd.append("session", sid);
      fd.append("message", text);
      fd.append("mode", mode);
      const ac = new AbortController();
      abort.current = ac;
      const res = await fetch("/api/chat_stream", { method: "POST", credentials: "same-origin", body: fd, signal: ac.signal });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let idx: number;
        while ((idx = buf.indexOf("\n\n")) >= 0) {
          const block = buf.slice(0, idx); buf = buf.slice(idx + 2);
          const line = block.split("\n").find((l) => l.startsWith("data: "));
          if (!line) continue;
          const payload = line.slice(6);
          if (payload === "[DONE]") continue;
          let ev: any; try { ev = JSON.parse(payload); } catch { continue; }
          if (ev.delta !== undefined && !ev.thinking) append(ev.delta);
          else if (ev.type === "tool_start") append(`\n\n› ${ev.tool}${ev.command ? " " + ev.command : ""}\n`);
          else if (ev.type === "tool_output") append(`${(ev.output || "").slice(0, 500)}\n`);
        }
      }
    } catch (e: any) {
      if (e.name !== "AbortError") append(`\n[error: ${e.message}]`);
    } finally {
      setMessages((m) => { const c = [...m]; const last = c[c.length - 1]; if (last) last.streaming = false; return c; });
      setBusy(false); abort.current = null; loadSessions();
    }
  }

  async function stop() {
    abort.current?.abort();
    if (sessionId) { try { await fetch(`/api/chat/stop/${sessionId}`, { method: "POST", credentials: "same-origin" }); } catch { /* */ } }
  }

  return (
    <div className="space-y-4 h-[calc(100vh-4rem)] flex flex-col">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-2xl font-semibold tracking-tight gc-glow-text mr-auto">Chat</h1>
        <Select value={modelKey} onChange={(e) => setModelKey(e.target.value)} className="w-60" title={curModel?.label}>
          {models.length === 0 && <option value="">no models configured</option>}
          {models.map((m) => <option key={m.key} value={m.key} disabled={m.offline}>{m.label}</option>)}
        </Select>
        <Select value={sessionId} onChange={(e) => e.target.value ? openSession(e.target.value) : newChat()} className="w-48">
          <option value="">+ New chat</option>
          {sessions.map((s) => <option key={s.id} value={s.id}>{s.name || s.id.slice(0, 8)}</option>)}
        </Select>
        <Select value={mode} onChange={(e) => setMode(e.target.value as any)} className="w-24">
          <option value="chat">chat</option>
          <option value="agent">agent</option>
        </Select>
        <Button variant="outline" onClick={newChat}>New</Button>
      </div>

      <div ref={threadRef} className="flex-1 overflow-y-auto rounded-xl border border-border/60 bg-card/40 p-4 space-y-4">
        {messages.length === 0 && <p className="text-sm text-muted-foreground text-center mt-10">Pick a model and say hello. The core agent runs on the existing backend.</p>}
        {messages.map((m, i) => (
          <div key={i} className={cn("flex", m.role === "user" ? "justify-end" : "justify-start")}>
            <div className={cn(
              "rounded-lg px-3 py-2 text-sm max-w-[85%]",
              m.role === "user" ? "bg-primary/15 border border-primary/30 whitespace-pre-wrap" : "bg-muted/40 border border-border/50"
            )}>
              {m.role !== "user" && <Badge variant="secondary" className="mb-1 text-[10px]">{m.role}</Badge>}
              {m.role === "user"
                ? m.content
                : (m.content ? <Markdown text={m.content} /> : (m.streaming ? "…" : ""))}
            </div>
          </div>
        ))}
      </div>

      <div className="flex gap-2 items-stretch pb-2">
        <Textarea
          className="min-h-[44px] max-h-40"
          placeholder="Message…  (Enter to send, Shift+Enter for newline)"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
        />
        {busy
          ? <Button variant="outline" className="h-auto self-stretch" onClick={stop}>Stop</Button>
          : <Button className="h-auto self-stretch" onClick={send} disabled={!input.trim()}>Send</Button>}
      </div>
    </div>
  );
}
