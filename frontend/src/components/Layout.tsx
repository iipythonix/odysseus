import { ReactNode, useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  MessageSquare, LayoutGrid, GraduationCap, Cpu, Server, BookOpen, Boxes, Mic, Globe, LogOut, Menu, X,
  MessagesSquare, Scale, ListTodo, StickyNote, Brain, Calendar, Mail, Users, FileText, Image as ImageIcon,
  Package, Settings as SettingsIcon, Sparkles, Stethoscope,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { post } from "@/lib/api";
import { THEMES, currentTheme, currentCustom, setTheme } from "@/lib/theme";

const sections: { title: string; items: { to: string; label: string; icon: any }[] }[] = [
  { title: "Chat", items: [
    { to: "/chat", label: "Chat", icon: MessageSquare },
    { to: "/sessions", label: "Sessions", icon: MessagesSquare },
    { to: "/compare", label: "Compare", icon: Scale },
  ] },
  { title: "Plan", items: [
    { to: "/tasks", label: "Tasks", icon: ListTodo },
    { to: "/notes", label: "Notes", icon: StickyNote },
    { to: "/memory", label: "Memory", icon: Brain },
    { to: "/calendar", label: "Calendar", icon: Calendar },
  ] },
  { title: "Comms", items: [
    { to: "/email", label: "Email", icon: Mail },
    { to: "/contacts", label: "Contacts", icon: Users },
  ] },
  { title: "Studio", items: [
    { to: "/documents", label: "Documents", icon: FileText },
    { to: "/gallery", label: "Gallery", icon: ImageIcon },
    { to: "/knowledge", label: "Knowledge", icon: BookOpen },
  ] },
  { title: "Models", items: [
    { to: "/serving", label: "Serving", icon: Server },
    { to: "/cookbook", label: "Cookbook", icon: Package },
    { to: "/training", label: "Training", icon: GraduationCap },
    { to: "/acp", label: "ACP agents", icon: Cpu },
    { to: "/skills", label: "Skills", icon: Sparkles },
    { to: "/mcp-import", label: "MCP import", icon: Boxes },
  ] },
  { title: "Tools", items: [
    { to: "/browser", label: "Browser", icon: Globe },
    { to: "/voice", label: "Voice", icon: Mic },
    { to: "/workspace", label: "Workspace", icon: LayoutGrid },
  ] },
];

export function Layout({ children }: { children: ReactNode }) {
  const loc = useLocation();
  const [open, setOpen] = useState(false);
  const [theme, setT] = useState(currentTheme());
  // Resync when the theme changes elsewhere (Settings → Appearance editor).
  useEffect(() => {
    const sync = () => setT(currentTheme());
    window.addEventListener("odysseus-theme", sync);
    return () => window.removeEventListener("odysseus-theme", sync);
  }, []);

  async function logout() {
    try {
      await post("/api/auth/logout");
    } catch {
      /* ignore */
    }
    window.location.href = "/app/login";
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      {/* mobile top bar */}
      <div className="md:hidden sticky top-0 z-30 flex h-14 items-center gap-3 border-b bg-background px-4">
        <Button variant="ghost" size="icon" onClick={() => setOpen(true)} aria-label="Open menu">
          <Menu className="size-5" />
        </Button>
        <span className="font-semibold tracking-tight gc-glow-text">ODYSSEUS</span>
      </div>

      {open && <div className="fixed inset-0 z-40 bg-black/60 md:hidden" onClick={() => setOpen(false)} />}

      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-50 w-60 border-r border-border/80 bg-background/95 gc-grid flex flex-col transition-transform md:translate-x-0",
          open ? "translate-x-0" : "-translate-x-full"
        )}
      >
        <div className="h-14 flex items-center gap-2 px-5 border-b border-border/80">
          <span className="text-lg font-bold tracking-[0.2em] text-primary gc-glow-text">ODYSSEUS</span>
          <span className="text-[9px] rounded border border-border/60 px-1.5 py-0.5 text-primary/80 uppercase tracking-wider">grid</span>
          <Button variant="ghost" size="icon" className="ml-auto md:hidden" onClick={() => setOpen(false)} aria-label="Close menu">
            <X className="size-5" />
          </Button>
        </div>
        <nav className="flex-1 overflow-y-auto p-3 space-y-3">
          {sections.map((sec) => (
            <div key={sec.title} className="space-y-0.5">
              <span className="px-2 text-[9px] uppercase tracking-[0.18em] text-muted-foreground/70">{sec.title}</span>
              {sec.items.map((n) => {
                const active = loc.pathname === n.to || (n.to === "/chat" && loc.pathname === "/");
                return (
                  <Link
                    key={n.to}
                    to={n.to}
                    onClick={() => setOpen(false)}
                    className={cn(
                      "flex items-center gap-3 rounded-md px-3 py-1.5 text-[13px] uppercase tracking-wide transition-colors",
                      active
                        ? "bg-primary/10 text-primary border border-primary/30 gc-glow-text"
                        : "text-muted-foreground hover:bg-accent/15 hover:text-foreground"
                    )}
                  >
                    <n.icon className="size-4" /> {n.label}
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>
        <div className="p-3 border-t border-border/80 space-y-2">
          <Link to="/doctor" onClick={() => setOpen(false)}
            className={cn("flex items-center gap-3 rounded-md px-3 py-1.5 text-[13px] uppercase tracking-wide transition-colors",
              loc.pathname === "/doctor" ? "bg-primary/10 text-primary border border-primary/30 gc-glow-text" : "text-muted-foreground hover:bg-accent/15 hover:text-foreground")}>
            <Stethoscope className="size-4" /> Doctor
          </Link>
          <Link to="/settings" onClick={() => setOpen(false)}
            className={cn("flex items-center gap-3 rounded-md px-3 py-1.5 text-[13px] uppercase tracking-wide transition-colors",
              loc.pathname === "/settings" ? "bg-primary/10 text-primary border border-primary/30 gc-glow-text" : "text-muted-foreground hover:bg-accent/15 hover:text-foreground")}>
            <SettingsIcon className="size-4" /> Settings
          </Link>
          <div className="space-y-1">
            <div className="flex items-center justify-between px-1">
              <span className="text-[10px] uppercase tracking-wider text-muted-foreground">Theme</span>
              <Link to="/settings" onClick={() => setOpen(false)} className="text-[10px] uppercase tracking-wider text-primary/80 hover:text-primary">Customize</Link>
            </div>
            <Select value={theme} onChange={(e) => { setT(e.target.value); setTheme(e.target.value); }} className="h-8 text-xs uppercase">
              {THEMES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
              {currentCustom() && <option value="custom">Custom</option>}
            </Select>
          </div>
          <Button variant="ghost" size="sm" className="w-full justify-start gap-3 text-muted-foreground uppercase tracking-wide" onClick={logout}>
            <LogOut className="size-4" /> Log out
          </Button>
        </div>
      </aside>

      <main className="md:pl-60">
        <div className="mx-auto max-w-7xl px-4 sm:px-8 py-8">{children}</div>
      </main>
    </div>
  );
}
