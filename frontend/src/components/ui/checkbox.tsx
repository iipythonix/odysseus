import * as React from "react";
import { cn } from "@/lib/utils";

// Native checkbox with a small accent; pairs with a <label> for shadcn-ish forms.
const Checkbox = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, ...props }, ref) => (
    <input
      type="checkbox"
      ref={ref}
      className={cn("h-4 w-4 rounded border-input accent-primary align-middle", className)}
      {...props}
    />
  )
);
Checkbox.displayName = "Checkbox";

export { Checkbox };
