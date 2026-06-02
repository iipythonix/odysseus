// Theming. The app ships six gridcn (thegridcn.com) deity presets, each mapped
// to OKLCH tokens in index.css via the `data-theme` attribute on <html>. On top
// of those, a fully custom theme can override any token: it's stored as inline
// CSS custom properties on <html> (which win over the [data-theme] defaults) and
// persisted in localStorage. See the Appearance tab in Settings.

export const THEMES = [
  { id: "tron", label: "Tron", hue: "#00D4FF" },
  { id: "athena", label: "Athena", hue: "#FFD700" },
  { id: "poseidon", label: "Poseidon", hue: "#3B82F6" },
  { id: "ares", label: "Ares", hue: "#FF3333" },
  { id: "clu", label: "Clu", hue: "#FF6600" },
  { id: "aphrodite", label: "Aphrodite", hue: "#FF1493" },
] as const;

// Every overridable color token (names match the CSS custom properties without
// the `--` prefix, and the Tailwind color mapping in tailwind.config.js).
export const THEME_VARS = [
  "background", "foreground",
  "card", "card-foreground",
  "popover", "popover-foreground",
  "primary", "primary-foreground",
  "secondary", "secondary-foreground",
  "muted", "muted-foreground",
  "accent", "accent-foreground",
  "border", "input", "ring", "glow",
  "destructive",
] as const;
export type ThemeVar = (typeof THEME_VARS)[number];

export const FONTS = [
  { id: "mono", label: "Monospace", stack: 'ui-monospace, "Cascadia Code", "JetBrains Mono", "Fira Code", Consolas, monospace' },
  { id: "sans", label: "Sans-serif", stack: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif' },
  { id: "serif", label: "Serif", stack: 'Georgia, "Times New Roman", serif' },
];

export type CustomTheme = {
  base: string;                         // preset the custom theme started from
  tokens: Partial<Record<ThemeVar, string>>; // var name -> "L C H" OKLCH components
  radius?: string;                      // e.g. "0.5rem"
  font?: string;                        // CSS font-family stack
};

const KEY = "gridcn-theme";        // active theme id, or "custom"
const CUSTOM_KEY = "gridcn-custom"; // serialized CustomTheme

export function currentTheme(): string {
  return localStorage.getItem(KEY) || "tron";
}

export function currentCustom(): CustomTheme | null {
  try {
    const raw = localStorage.getItem(CUSTOM_KEY);
    return raw ? (JSON.parse(raw) as CustomTheme) : null;
  } catch {
    return null;
  }
}

// Set or clear the inline custom-property overrides on <html>.
function applyCustomVars(c: CustomTheme | null) {
  const s = document.documentElement.style;
  for (const k of THEME_VARS) {
    const v = c?.tokens?.[k];
    if (v) s.setProperty(`--${k}`, v);
    else s.removeProperty(`--${k}`);
  }
  if (c?.radius) s.setProperty("--radius", c.radius); else s.removeProperty("--radius");
  if (c?.font) s.setProperty("--app-font", c.font); else s.removeProperty("--app-font");
}

export function applyGridcnTheme(theme?: string) {
  const t = theme || currentTheme();
  const html = document.documentElement;
  html.classList.add("dark");
  if (t === "custom") {
    const c = currentCustom();
    html.dataset.theme = c?.base || "tron";
    applyCustomVars(c);
  } else {
    html.dataset.theme = t;
    applyCustomVars(null);
  }
  // Let other mounted components (e.g. the sidebar theme picker) resync.
  try { window.dispatchEvent(new Event("odysseus-theme")); } catch { /* SSR/first paint */ }
}

export function setTheme(theme: string) {
  localStorage.setItem(KEY, theme);
  applyGridcnTheme(theme);
}

// Persist a custom theme and make it active.
export function saveCustomTheme(c: CustomTheme) {
  localStorage.setItem(CUSTOM_KEY, JSON.stringify(c));
  localStorage.setItem(KEY, "custom");
  applyGridcnTheme("custom");
}

// Drop the custom theme entirely and fall back to a named preset.
export function clearCustomTheme(fallback = "tron") {
  localStorage.removeItem(CUSTOM_KEY);
  setTheme(fallback);
}

// Read a preset's fully-resolved token values (shared base + per-theme
// overrides) straight from the stylesheet — index.css stays the source of
// truth. Done synchronously with inline overrides stripped so the live theme
// isn't disturbed and no intermediate frame is painted.
export function resolveThemeTokens(baseId: string): Record<string, string> {
  const html = document.documentElement;
  const prevTheme = html.dataset.theme;
  const prevInline: Record<string, string> = {};
  for (const k of THEME_VARS) {
    prevInline[k] = html.style.getPropertyValue(`--${k}`);
    html.style.removeProperty(`--${k}`);
  }
  const prevRadius = html.style.getPropertyValue("--radius");
  html.style.removeProperty("--radius");

  html.dataset.theme = baseId;
  const cs = getComputedStyle(html);
  const out: Record<string, string> = {};
  for (const k of THEME_VARS) out[k] = cs.getPropertyValue(`--${k}`).trim();
  out.radius = cs.getPropertyValue("--radius").trim() || "0.5rem";

  html.dataset.theme = prevTheme || "tron";
  for (const k of THEME_VARS) if (prevInline[k]) html.style.setProperty(`--${k}`, prevInline[k]);
  if (prevRadius) html.style.setProperty("--radius", prevRadius);
  return out;
}

/* ───────────────────────── color conversion ─────────────────────────
   The color picker speaks hex; the tokens are bare OKLCH "L C H" components
   so Tailwind can inject alpha via oklch(var(--x)/<alpha>). Convert both ways
   (sRGB ↔ linear ↔ OKLab ↔ OKLCH). */

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const srgbToLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const linearToSrgb = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);

function hexToRgb(hex: string): [number, number, number] {
  let h = hex.replace("#", "").trim();
  if (h.length === 3) h = h.split("").map((x) => x + x).join("");
  return [parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255];
}
function rgbToHex(r: number, g: number, b: number): string {
  const h = (v: number) => Math.round(clamp01(v) * 255).toString(16).padStart(2, "0");
  return `#${h(r)}${h(g)}${h(b)}`;
}

export function hexToOklch(hex: string): string {
  const [r, g, b] = hexToRgb(hex).map(srgbToLinear) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const C = Math.sqrt(A * A + B * B);
  let H = (Math.atan2(B, A) * 180) / Math.PI;
  if (H < 0) H += 360;
  return `${+L.toFixed(4)} ${+C.toFixed(4)} ${+H.toFixed(2)}`;
}

export function oklchToHex(str: string): string {
  const parts = (str || "").trim().split(/[\s/]+/).map(Number);
  const L = parts[0] || 0, C = parts[1] || 0, H = parts[2] || 0;
  const hr = (H * Math.PI) / 180;
  const a = C * Math.cos(hr), b = C * Math.sin(hr);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const r = linearToSrgb(+4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s);
  const g = linearToSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s);
  const bl = linearToSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s);
  return rgbToHex(r, g, bl);
}
