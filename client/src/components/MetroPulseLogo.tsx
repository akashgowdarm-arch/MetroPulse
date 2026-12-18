import { cn } from "@/utils/cn";

export function MetroPulseLogo({
  className,
  subtitle = "Predict. Connect. Move.",
}: {
  className?: string;
  subtitle?: string;
}) {
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <svg width="40" height="40" viewBox="0 0 40 40" fill="none" aria-hidden="true">
        <rect width="40" height="40" rx="12" fill="#6732cf"/>
        <path d="M7 27 14 12 20 24 26 12 33 27" stroke="white" strokeWidth="3.7" strokeLinejoin="round" strokeLinecap="round"/>
        <circle cx="33" cy="27" r="3" fill="#ffca57"/>
      </svg>
      <div>
        <span className="block text-xl font-extrabold tracking-tight text-foreground">
          MetroPulse
        </span>
        <span className="block text-[11px] text-muted">{subtitle}</span>
      </div>
    </div>
  );
}
