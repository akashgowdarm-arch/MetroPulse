import { AlertTriangle, CheckCircle2, Info, XCircle } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/utils/cn";

type AlertVariant = "info" | "success" | "warning" | "error";

const STYLES: Record<AlertVariant, string> = {
  info: "border-primary/35 bg-primary/10 text-foreground",
  success: "border-success/35 bg-success/10 text-foreground",
  warning: "border-warning/35 bg-warning/10 text-foreground",
  error: "border-error/40 bg-error/10 text-foreground",
};

const ICONS = {
  info: Info,
  success: CheckCircle2,
  warning: AlertTriangle,
  error: XCircle,
};

export function Alert({
  variant = "info",
  title,
  children,
  className,
}: {
  variant?: AlertVariant;
  title?: string;
  children: ReactNode;
  className?: string;
}) {
  const Icon = ICONS[variant];
  const role = variant === "error" || variant === "warning" ? "alert" : "status";

  return (
    <div
      role={role}
      className={cn(
        "flex items-start gap-3 rounded-xl border p-3.5 text-xs leading-relaxed",
        STYLES[variant],
        className
      )}
    >
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1 space-y-0.5">
        {title && <p className="font-semibold">{title}</p>}
        <div className="text-muted">{children}</div>
      </div>
    </div>
  );
}
