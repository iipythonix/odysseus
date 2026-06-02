import { useEffect, useRef, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Select } from "@/components/ui/select";
import { get, post } from "@/lib/api";
import { PageHeader } from "@/components/PageHeader";
import { cn } from "@/lib/utils";

export default function Voice() {
  const [endpoints, setEndpoints] = useState<any[]>([]);
  const [ep, setEp] = useState("");
  const [live, setLive] = useState(false);
  const [status, setStatus] = useState("Pick a model, then press & hold the mic (Chrome/Edge).");
  const [log, setLog] = useState<{ you?: string; bot?: string }[]>([]);
  const rec = useRef<any>(null);
  const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

  useEffect(() => {
    get("/api/voice/endpoints").then((d) => setEndpoints(d.endpoints || []));
    if (!SR) setStatus("This browser has no SpeechRecognition — use Chrome or Edge.");
  }, []);

  function speak(t: string) { try { speechSynthesis.speak(new SpeechSynthesisUtterance(t)); } catch { /* */ } }

  function start() {
    if (!SR) return;
    const r = new SR();
    r.lang = "en-US";
    r.interimResults = false;
    setLive(true);
    setStatus("Listening…");
    r.onresult = async (e: any) => {
      const text = e.results[0][0].transcript;
      setLog((l) => [{ you: text }, ...l]);
      try {
        const resp = await post("/api/voice/reply", { text, endpoint_id: ep || null });
        setLog((l) => [{ bot: resp.reply }, ...l]);
        speak(resp.reply);
      } catch (err: any) {
        setLog((l) => [{ bot: "✖ " + err.message }, ...l]);
      }
    };
    r.onend = () => { setLive(false); setStatus("Hold the mic to talk."); };
    r.onerror = (e: any) => setStatus("Mic error: " + e.error);
    r.start();
    rec.current = r;
  }
  function stop() { try { rec.current?.stop(); } catch { /* */ } }

  return (
    <div className="space-y-6 text-center">
      <PageHeader title="Voice" subtitle="Hands-free voice chat — STT/TTS in the browser." />
      <div className="max-w-md mx-auto space-y-6">
        <Select value={ep} onChange={(e) => setEp(e.target.value)}>
          {endpoints.length === 0 && <option value="">(no model endpoints)</option>}
          {endpoints.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
        </Select>
        <button
          onMouseDown={start} onMouseUp={stop}
          onTouchStart={(e) => { e.preventDefault(); start(); }} onTouchEnd={(e) => { e.preventDefault(); stop(); }}
          className={cn("size-32 rounded-full font-semibold transition", live ? "bg-emerald-500 text-black animate-pulse" : "bg-primary text-primary-foreground")}
        >
          Hold to talk
        </button>
        <p className="text-sm text-muted-foreground">{status}</p>
        <div className="space-y-2 text-left">
          {log.map((m, i) => (
            <Card key={i}><CardContent className="p-3 text-sm">
              {m.you ? <span className="text-muted-foreground">› {m.you}</span> : m.bot}
            </CardContent></Card>
          ))}
        </div>
      </div>
    </div>
  );
}
