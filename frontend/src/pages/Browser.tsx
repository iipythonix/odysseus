import { useEffect, useRef, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { get, post } from "@/lib/api";
import { PageHeader } from "@/components/PageHeader";

export default function Browser() {
  const [available, setAvailable] = useState<boolean | null>(null);
  const [url, setUrl] = useState("");
  const [status, setStatus] = useState("");
  const [img, setImg] = useState<string | null>(null);
  const [text, setText] = useState<string | null>(null);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    get("/api/browser/capabilities").then((c) => setAvailable(!!c.available)).catch(() => setAvailable(false));
    return () => { if (timer.current) clearInterval(timer.current); };
  }, []);

  async function shot() {
    try {
      const s = await get("/api/browser/screenshot");
      setImg(s.image);
      setText(null);
    } catch { /* ignore */ }
  }
  async function go() {
    setStatus("navigating…");
    try {
      const r = await post("/api/browser/navigate", { url });
      setStatus(`${r.title} — ${r.url}`);
      await shot();
      if (timer.current) clearInterval(timer.current);
      timer.current = window.setInterval(shot, 2500);
    } catch (e: any) { setStatus(e.message); }
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Browser" subtitle="Drive a headless Chromium with a live screenshot view." />
      <Card><CardContent className="p-4 text-sm text-muted-foreground">
        {available === null ? "checking…" : available ? "Headless Chromium ready." :
          "Playwright not installed — run: pip install playwright && playwright install chromium"}
      </CardContent></Card>
      <div className="flex gap-2 flex-wrap">
        <Input className="flex-1 min-w-[200px]" placeholder="example.com" value={url}
          onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === "Enter" && go()} />
        <Button onClick={go}>Go</Button>
        <Button variant="outline" onClick={async () => { try { setText((await get("/api/browser/text")).text); setImg(null); } catch (e: any) { setStatus(e.message); } }}>Extract text</Button>
        <Button variant="outline" onClick={async () => { if (timer.current) clearInterval(timer.current); await post("/api/browser/close"); setImg(null); setText(null); setStatus("closed"); }}>Close</Button>
      </div>
      {status && <p className="text-sm text-muted-foreground">{status}</p>}
      {img && <img src={`data:image/png;base64,${img}`} className="rounded-lg border w-full" />}
      {text && <pre className="text-xs text-muted-foreground whitespace-pre-wrap rounded-lg border p-4 max-h-[400px] overflow-auto">{text}</pre>}
    </div>
  );
}
