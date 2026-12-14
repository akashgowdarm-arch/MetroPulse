import { cva, type VariantProps } from "class-variance-authority";
import type { HTMLAttributes } from "react";
import { cn } from "@/utils/cn";

const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap",
  {
    variants: {
      variant: {
        default: "border-border bg-surface-elevated text-foreground",
        primary:
          "border-primary/40 bg-primary/15 text-cyan-800 dark:text-cyan-300",
        secondary:
          "border-secondary/40 bg-secondary/15 text-violet-800 dark:text-violet-300",
        success:
          "border-success/40 bg-success/15 text-emerald-800 dark:text-emerald-300",
        warning:
          "border-warning/40 bg-warning/15 text-amber-900 dark:text-amber-300",
        error:
          "border-error/40 bg-error/15 text-red-800 dark:text-red-300",
        simulated:
          "border-secondary/45 bg-secondary/15 text-violet-800 dark:text-violet-300",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
);

export interface BadgeProps
  extends HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <span className={cn(badgeVariants({ variant }), className)} {...props} />
  );
}
