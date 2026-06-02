import { useEffect, useRef, useState } from "react";
import { PageHeader } from "@/components/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Dialog } from "@/components/ui/dialog";
import { get, post, del, postForm } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Upload, Star, RotateCw, Tag, Trash2, Download, Heart, Wand2 } from "lucide-react";

type Img = { id: string; filename?: string; url?: string; prompt?: string; model?: string; width?: number; height?: number; favorite?: boolean; is_favorite?: boolean; user_tags?: string[]; tags?: string[] };
const srcOf = (i: Img) => i.url || (i.filename ? `/api/generated-image/${i.filename}` : "");

export default function Gallery() {
  const [items, setItems] = useState<Img[]>([]);
  const [search, setSearch] = useState("");
  const [favOnly, setFavOnly] = useState(false);
  const [open, setOpen] = useState<Img | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = () => {
    const qs = new URLSearchParams({ sort: "recent", limit: "120" });
    if (search.trim()) qs.set("search", search);
    if (favOnly) qs.set("favorites", "1");
    return get(`/api/gallery/library?${qs}`).then((d) => setItems(d.items || [])).catch(() => setItems([]));
  };
  useEffect(() => { load(); }, [favOnly]);

  async function upload(files: FileList | null) {
    if (!files) return;
    for (const file of Array.from(files)) { try { await postForm("/api/gallery/upload", { file }); } catch { /* */ } }
    load();
  }

  return (
    <div className="space-y-4">
      <PageHeader title="Gallery" subtitle="Your images — upload, organize, tag."
        action={<>
          <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(e) => upload(e.target.files)} />
          <Button onClick={() => fileRef.current?.click()}><Upload className="size-4 mr-1" /> Upload</Button>
        </>} />
      <div className="flex flex-wrap items-center gap-2">
        <Input className="max-w-xs" placeholder="Search prompt/tags…" value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => e.key === "Enter" && load()} />
        <Button variant={favOnly ? "default" : "outline"} size="sm" onClick={() => setFavOnly((f) => !f)}><Heart className="size-4 mr-1" /> Favorites</Button>
      </div>

      {items.length === 0 && <p className="text-sm text-muted-foreground">No images yet.</p>}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
        {items.map((i) => (
          <button key={i.id} onClick={() => setOpen(i)} className="group relative aspect-square overflow-hidden rounded-lg border border-border/60 hover:gc-glow">
            <img src={srcOf(i)} alt={i.prompt || ""} loading="lazy" className="size-full object-cover transition-transform group-hover:scale-105" />
            {(i.favorite || i.is_favorite) && <Star className="absolute top-1.5 right-1.5 size-4 text-yellow-400" fill="currentColor" />}
          </button>
        ))}
      </div>

      {open && <Viewer img={open} onClose={() => setOpen(null)} onChanged={() => { load(); }} onDeleted={() => { setOpen(null); load(); }} />}
    </div>
  );
}

function Viewer({ img, onClose, onChanged, onDeleted }: { img: Img; onClose: () => void; onChanged: () => void; onDeleted: () => void }) {
  const [cur, setCur] = useState<Img>(img);
  const [busy, setBusy] = useState("");
  const [aiPreview, setAiPreview] = useState("");
  const fav = cur.favorite ?? cur.is_favorite ?? false;

  async function favorite() { await post(`/api/gallery/${cur.id}/favorite`, { favorite: !fav }); setCur({ ...cur, favorite: !fav, is_favorite: !fav }); onChanged(); }
  async function rotate() { setBusy("rotate"); try { await post(`/api/gallery/${cur.id}/rotate`, { clockwise: true }); setCur({ ...cur }); onChanged(); } finally { setBusy(""); } }
  async function aiTag() { setBusy("tag"); try { const r = await post(`/api/gallery/${cur.id}/ai-tag`, {}); setCur({ ...cur, ...r }); onChanged(); } catch { /* */ } finally { setBusy(""); } }
  async function remove() { if (confirm("Delete this image?")) { await del(`/api/gallery/${cur.id}`); onDeleted(); } }

  async function aiTool(endpoint: string, label: string) {
    setBusy(label); setAiPreview("");
    try {
      const blob = await (await fetch(srcOf(cur), { credentials: "same-origin" })).blob();
      const dataUrl: string = await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result)); fr.readAsDataURL(blob); });
      const r = await post(endpoint, { image: dataUrl, scale: 2, strength: 0.5 });
      const out = r.image || "";
      setAiPreview(out.startsWith("data:") ? out : `data:image/png;base64,${out}`);
    } catch (e: any) { setAiPreview(""); alert(`AI tool failed: ${e.message}`); } finally { setBusy(""); }
  }

  return (
    <Dialog open onClose={onClose} title={cur.prompt ? cur.prompt.slice(0, 60) : "Image"} className="max-w-3xl">
      <div className="grid sm:grid-cols-[2fr_1fr] gap-4">
        <img src={aiPreview || srcOf(cur)} alt="" className="w-full rounded-lg border border-border/60 object-contain max-h-[60vh]" />
        <div className="space-y-2 text-sm">
          <div className="text-xs text-muted-foreground">{cur.width}×{cur.height}{cur.model ? ` · ${cur.model}` : ""}</div>
          {(cur.user_tags || cur.tags || []).length > 0 && (
            <div className="flex flex-wrap gap-1">{(cur.user_tags || cur.tags || []).map((t, i) => <Badge key={i} variant="outline" className="text-[10px]">{t}</Badge>)}</div>
          )}
          <div className="grid grid-cols-2 gap-2 pt-1">
            <Button size="sm" variant="outline" onClick={favorite}><Star className="size-4 mr-1" fill={fav ? "currentColor" : "none"} /> {fav ? "Unfav" : "Fav"}</Button>
            <Button size="sm" variant="outline" onClick={rotate} disabled={busy === "rotate"}><RotateCw className="size-4 mr-1" /> Rotate</Button>
            <Button size="sm" variant="outline" onClick={aiTag} disabled={busy === "tag"}><Tag className="size-4 mr-1" /> AI tag</Button>
            <Button size="sm" variant="outline" onClick={() => window.open(srcOf(cur), "_blank")}><Download className="size-4 mr-1" /> Open</Button>
          </div>
          <div className="pt-2 text-xs uppercase tracking-wide text-muted-foreground">AI tools</div>
          <div className="grid grid-cols-2 gap-2">
            <Button size="sm" variant="outline" onClick={() => aiTool("/api/image/remove-bg", "rembg")} disabled={!!busy}><Wand2 className="size-4 mr-1" /> {busy === "rembg" ? "…" : "Remove BG"}</Button>
            <Button size="sm" variant="outline" onClick={() => aiTool("/api/image/upscale-local", "upscale")} disabled={!!busy}><Wand2 className="size-4 mr-1" /> {busy === "upscale" ? "…" : "Upscale"}</Button>
          </div>
          {aiPreview && <p className="text-xs text-muted-foreground">Preview shown — right-click → Save to keep it.</p>}
          <Button size="sm" variant="outline" className="w-full text-destructive" onClick={remove}><Trash2 className="size-4 mr-1" /> Delete</Button>
        </div>
      </div>
    </Dialog>
  );
}
