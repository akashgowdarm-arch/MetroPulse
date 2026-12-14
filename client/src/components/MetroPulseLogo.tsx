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
      <svg
        width="36"
        height="36"
        viewBox="0 0 64 64"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect width="64" height="64" rx="14" fill="#070B14" />
        <rect
          x="3"
          y="3"
          width="58"
          height="58"
          rx="12"
          stroke="#06B6D4"
          strokeOpacity="0.4"
          strokeWidth="2"
        />
        <path
          d="M14 40L24 22L32 34L42 18L50 40"
          stroke="#06B6D4"
          strokeWidth="4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="14" cy="40" r="3.5" fill="#8B5CF6" />
        <circle cx="32" cy="34" r="3.5" fill="#06B6D4" />
        <circle cx="50" cy="40" r="3.5" fill="#10B981" />
      </svg>
      <div>
        <span className="block text-base font-bold tracking-tight text-foreground">
          MetroPulse
        </span>
        <span className="block text-[11px] text-muted">{subtitle}</span>
      </div>
    </div>
  );
}
