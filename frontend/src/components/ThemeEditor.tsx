import { useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  THEMES, FONTS, THEME_VARS, type ThemeVar, type CustomTheme,
  currentTheme, currentCustom, resolveThemeTokens,
  saveCustomTheme, clearCustomTheme, hexToOklch, oklchToHex,
} from "@/lib/theme";

const LABELS: Record<ThemeVar, string> = {
  background: "Background", foreground: "Text",
  card: "Card surface", "card-foreground": "Card text",
  popover: "Popover surface", "popover-foreground": "Popover text",
  primary: "Accent (primary)", "primary-foreground": "On-accent text",
  secondary: "Secondary", "secondary-foreground": "Secondary text",
  muted: "Muted surface", "muted-foreground": "Muted text",
  accent: "Hover accent", "accent-foreground": "On-hover text",
  border: "Border", input: "Input border", ring: "Focus ring", glow: "Glow",
  destructive: "Destructive / error",
};

const GROUPS: { title: string; vars: ThemeVar[] }[] = [
  { title: "Core", vars: ["background", "foreground", "primary", "primary-foreground", "border"] },
  { title: "Accents & states", vars: ["accent", "accent-foreground", "ring", "glow", "destructive", "input"] },
  { title: "Surfaces", vars: ["card", "card-foreground", "popover", "popover-foreground", "secondary", "secondary-foreground", "muted", "muted-foreground"] },
];

function radiusToPx(r?: string): number {
  if (!r) return 8;
  if (r.endsWith("rem")) return Math.round(parseFloat(r) * 16);
  if (r.endsWith("px")) return Math.round(parseFloat(r));
  return 8;
}

// Seed a fresh custom theme from a preset's resolved tokens.
function seedFrom(base: string, keepFont?: string): CustomTheme {
  const resolved = resolveThemeTokens(base);
  const tokens: Partial<Record<ThemeVar, string>> = {};
  for (const k of THEME_VARS) tokens[k] = resolved[k];
  return { base, tokens, radius: resolved.radius, font: keepFont };
}

export function ThemeEditor() {
  const [draft, setDraft] = useState<CustomTheme>(() => {
    const active = currentCustom();
    if (currentTheme() === "custom" && active) {
      // Backfill any tokens a saved theme might be missing.
      const resolved = resolveThemeTokens(active.base || "tron");
      const tokens = { ...resolved, ...active.tokens } as Partial<Record<ThemeVar, string>>;
      return { ...active, tokens };
    }
    return seedFrom(currentTheme() === "custom" ? "tron" : currentTheme());
  });
  const [io, setIo] = useState(false);
  const [ioText, setIoText] = useState("");
  const [ioMsg, setIoMsg] = useState("");

  // Apply + persist on every change — the live app is the preview.
  function commit(next: CustomTheme) {
    setDraft(next);
    saveCustomTheme(next);
  }
  const setToken = (k: ThemeVar, hex: string) =>
    commit({ ...draft, tokens: { ...draft.tokens, [k]: hexToOklch(hex) } });
  const setRadius = (px: number) => commit({ ...draft, radius: `${px}px` });
  const setFont = (stack: string) => commit({ ...draft, font: stack || undefined });
  const setBase = (base: string) => commit(seedFrom(base, draft.font));

  function resetToPreset() {
    clearCustomTheme(draft.base || "tron");
    setDraft(seedFrom(draft.base || "tron"));
  }

  function applyImport() {
    try {
      const parsed = JSON.parse(ioText) as CustomTheme;
      if (!parsed || typeof parsed !== "object" || !parsed.tokens) throw new Error("missing tokens");
      const resolved = resolveThemeTokens(parsed.base || "tron");
      commit({ base: parsed.base || "tron", tokens: { ...resolved, ...parsed.tokens }, radius: parsed.radius, font: parsed.font });
      setIoMsg("Imported ✓");
    } catch (e: any) {
      setIoMsg("Invalid theme JSON: " + (e.message || e));
    }
  }

  const isCustom = currentTheme() === "custom";
  const fontId = useMemo(() => FONTS.find((f) => f.stack === draft.font)?.id || "mono", [draft.font]);

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <CardTitle className="text-sm flex items-center gap-2">
            Theme {isCustom ? <Badge className="text-[10px]">custom active</Badge> : <Badge variant="secondary" className="text-[10px]">preset: {draft.base}</Badge>}
          </CardTitle>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => { setIoText(JSON.stringify(draft, null, 2)); setIo((v) => !v); setIoMsg(""); }}>Import / Export</Button>
            <Button variant="outline" size="sm" onClick={resetToPreset}>Reset to “{draft.base}”</Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-xs text-muted-foreground">Changes apply and save instantly. Pick a preset to start from, then recolor anything. The whole app is the preview.</p>

          <div className="grid sm:grid-cols-3 gap-3">
            <label className="space-y-1 block">
              <span className="text-xs text-muted-foreground">Start from preset</span>
              <Select value={draft.base} onChange={(e) => setBase(e.target.value)}>
                {THEMES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
              </Select>
            </label>
            <label className="space-y-1 block">
              <span className="text-xs text-muted-foreground">Font</span>
              <Select value={fontId} onChange={(e) => setFont(FONTS.find((f) => f.id === e.target.value)?.stack || "")}>
                {FONTS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
              </Select>
            </label>
            <label className="space-y-1 block">
              <span className="text-xs text-muted-foreground">Corner radius — {radiusToPx(draft.radius)}px</span>
              <input type="range" min={0} max={20} step={1} value={radiusToPx(draft.radius)}
                onChange={(e) => setRadius(parseInt(e.target.value, 10))}
                className="w-full accent-[oklch(var(--primary))] mt-2" />
            </label>
          </div>

          {io && (
            <div className="space-y-2 rounded-lg border border-border/60 p-3">
              <p className="text-xs text-muted-foreground">Copy this to back up or share your theme, or paste one in and Apply.</p>
              <textarea value={ioText} onChange={(e) => setIoText(e.target.value)} spellCheck={false}
                className="w-full h-40 rounded-md border border-input bg-transparent p-2 font-mono text-[11px] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring" />
              <div className="flex items-center gap-2">
                <Button size="sm" onClick={applyImport}>Apply pasted theme</Button>
                <Button size="sm" variant="outline" onClick={() => { navigator.clipboard?.writeText(ioText).then(() => setIoMsg("Copied ✓")).catch(() => {}); }}>Copy</Button>
                <span className="text-xs text-primary">{ioMsg}</span>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {GROUPS.map((g) => (
        <Card key={g.title}>
          <CardHeader><CardTitle className="text-sm">{g.title}</CardTitle></CardHeader>
          <CardContent className="grid sm:grid-cols-2 gap-x-6 gap-y-1">
            {g.vars.map((k) => {
              const hex = oklchToHex(draft.tokens[k] || "0 0 0");
              return (
                <label key={k} className="flex items-center justify-between gap-3 py-1.5">
                  <span className="text-sm">{LABELS[k]}</span>
                  <span className="flex items-center gap-2">
                    <span className="font-mono text-[10px] text-muted-foreground uppercase">{hex}</span>
                    <input type="color" value={hex} onChange={(e) => setToken(k, e.target.value)}
                      className="h-7 w-10 rounded border border-border/60 bg-transparent p-0 cursor-pointer"
                      title={`--${k}`} />
                  </span>
                </label>
              );
            })}
          </CardContent>
        </Card>
      ))}

      <Card>
        <CardHeader><CardTitle className="text-sm">Preview</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm">Primary</Button>
            <Button size="sm" variant="outline">Outline</Button>
            <Button size="sm" variant="secondary">Secondary</Button>
            <Button size="sm" variant="destructive">Destructive</Button>
            <Badge>Badge</Badge>
            <Badge variant="secondary">Secondary</Badge>
          </div>
          <Input placeholder="Input field" />
          <div className="rounded-lg border bg-card/40 p-3 text-sm">
            <span className="gc-glow-text font-medium">Card surface</span>
            <p className="text-muted-foreground">Muted body text on a card, with a <span className="text-primary">primary link</span>.</p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
