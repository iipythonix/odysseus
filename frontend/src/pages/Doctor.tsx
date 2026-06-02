import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { PageHeader } from "@/components/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { get, post } from "@/lib/api";
import {
  CheckCircle2, AlertTriangle, XCircle, RefreshCw, ExternalLink, Copy, ArrowRight, Check as CheckIcon,
} from "lucide-react";

type Fix = {
  kind: "install" | "external" | "link" | "command";
  label: string;
  packages?: string[];
  url?: string;
  route?: string;
  command?: string;
};
type Check = {
  id: string;
  category: string;
  label: string;
  status: "ok" | "warn" | "error";
  detail: string;
  fixes: Fix[];
};

const RANK: Record<Check["status"], number> = { error: 0, warn: 1, ok: 2 };
const ICON = {
  ok: { Comp: CheckCircle2, cls: "text-emerald-400" },
  warn: { Comp: AlertTriangle, cls: "text-amber-400" },
  error: { Comp: XCircle, cls: "text-red-400" },
};

export default function Doctor() {
  const nav = useNavigate();
  const [checks, setChecks] = useState<Check[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [note, setNote] = useState<Record<string, string>>({});
  const [copied, setCopied] = useState("");
  const timers = useRef<number[]>([]);

  const sortChecks = (cs: Check[]) => [...cs].sort((a, b) => RANK[a.status] - RANK[b.status]);

  async function load() {
    setBusy(true); setErr("");
    try {
      const d = await get("/api/doctor");
      setChecks(sortChecks(d.checks || []));
    } catch (e: any) {
      setErr(e.message || "Failed to run diagnostics");
      setChecks([]);
    } finally { setBusy(false); }
  }

  useEffect(() => {
    load();
    return () => { timers.current.forEach(clearInterval); };
  }, []);

  function pollUntilFixed(id: string) {
    let tries = 0;
    const t = window.setInterval(async () => {
      tries++;
      try {
        const d = await get("/api/doctor");
        setChecks(sortChecks(d.checks || []));
        const cur = (d.checks || []).find((c: Check) => c.id === id);
        if (cur && cur.status === "ok") {
          setNote((n) => ({ ...n, [id]: "Installed ✓" }));
          clearInterval(t);
        }
      } catch { /* keep polling */ }
      if (tries >= 40) clearInterval(t); // ~5 min at 8s, then stop
    }, 8000);
    timers.current.push(t);
  }

  async function runFix(c: Check, f: Fix) {
    if (f.kind === "external" && f.url) { window.open(f.url, "_blank", "noopener"); return; }
    if (f.kind === "link" && f.route) { nav(f.route); return; }
    if (f.kind === "command" && f.command) {
      try {
        await navigator.clipboard.writeText(f.command);
        setCopied(c.id + f.label);
        window.setTimeout(() => setCopied(""), 1500);
      } catch { /* clipboard blocked */ }
      return;
    }
    if (f.kind === "install" && f.packages?.length) {
      setNote((n) => ({ ...n, [c.id]: "Starting install…" }));
      try {
        await post("/api/training/install", { packages: f.packages });
        setNote((n) => ({ ...n, [c.id]: "Installing in the background (also visible in Training → Jobs). Re-checking…" }));
        pollUntilFixed(c.id);
      } catch (e: any) {
        setNote((n) => ({ ...n, [c.id]: e.message || "Install failed to start" }));
      }
    }
  }

  const issues = (checks || []).filter((c) => c.status !== "ok").length;
  const summary = checks == null ? "Running checks…"
    : issues === 0 ? "All clear — no configuration problems detected."
    : `${issues} item${issues === 1 ? "" : "s"} need${issues === 1 ? "s" : ""} attention.`;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Doctor"
        subtitle="Configuration & dependency health — click a fix to resolve it."
        action={<Button variant="outline" size="sm" onClick={load} disabled={busy}>
          <RefreshCw className={`size-4 mr-1 ${busy ? "animate-spin" : ""}`} /> Recheck
        </Button>}
      />

      <p className="text-sm text-muted-foreground">{summary}</p>
      {err && <p className="text-sm text-red-400">{err}</p>}

      <div className="space-y-3">
        {(checks || []).map((c) => {
          const { Comp, cls } = ICON[c.status];
          return (
            <Card key={c.id}>
              <CardContent className="p-4 flex items-start gap-3">
                <Comp className={`size-5 mt-0.5 shrink-0 ${cls}`} />
                <div className="flex-1 min-w-0 space-y-1.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-medium">{c.label}</span>
                    <Badge variant="secondary" className="text-[10px]">{c.category}</Badge>
                  </div>
                  <p className="text-sm text-muted-foreground">{c.detail}</p>
                  {c.fixes.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {c.fixes.map((f, i) => f.kind === "command" ? (
                        <button
                          key={i}
                          onClick={() => runFix(c, f)}
                          title="Copy to clipboard"
                          className="inline-flex items-center gap-2 rounded-md border border-border/60 bg-black/30 px-2 py-1 font-mono text-xs hover:border-primary/60 max-w-full"
                        >
                          <span className="truncate">{f.command}</span>
                          {copied === c.id + f.label
                            ? <CheckIcon className="size-3.5 shrink-0 text-emerald-400" />
                            : <Copy className="size-3.5 shrink-0 opacity-70" />}
                        </button>
                      ) : (
                        <Button
                          key={i}
                          size="sm"
                          variant={f.kind === "install" ? "default" : "outline"}
                          onClick={() => runFix(c, f)}
                        >
                          {f.label}
                          {f.kind === "external" && <ExternalLink className="size-3.5 ml-1" />}
                          {f.kind === "link" && <ArrowRight className="size-3.5 ml-1" />}
                        </Button>
                      ))}
                    </div>
                  )}
                  {note[c.id] && <p className="text-xs text-primary pt-0.5">{note[c.id]}</p>}
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
