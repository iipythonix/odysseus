import { ReactNode, useEffect } from "react";
import { cn } from "@/lib/utils";
import { X } from "lucide-react";

/** Minimal controlled modal — backdrop + centered panel with the gridcn glow. */
export function Dialog({
  open, onClose, title, children, className, footer,
}: {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  children: ReactNode;
  className?: string;
  footer?: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-black/70 p-4 sm:p-8" onMouseDown={onClose}>
      <div
        className={cn(
          "w-full max-w-lg rounded-xl border border-border/70 bg-card text-card-foreground gc-glow backdrop-blur-md my-auto",
          className
        )}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {(title || true) && (
          <div className="flex items-center justify-between gap-3 border-b border-border/60 px-4 py-3">
            <h2 className="text-sm font-semibold uppercase tracking-wide gc-glow-text">{title}</h2>
            <button className="text-muted-foreground hover:text-foreground" onClick={onClose} aria-label="Close">
              <X className="size-4" />
            </button>
          </div>
        )}
        <div className="p-4 space-y-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-border/60 px-4 py-3">{footer}</div>}
      </div>
    </div>
  );
}
