export function formatIstDateTime(utcInput?: string | null): string {
  if (!utcInput) return "—";
  const date = new Date(utcInput);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

export function formatPaiseToInr(paise: number): string {
  const inr = paise / 100;
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(inr);
}

/**
 * Prevents open redirects by allowing only relative single-slash internal paths.
 */
export function isSafeInternalPath(target?: string | null): target is string {
  if (!target) return false;
  if (!target.startsWith("/") || target.startsWith("//")) return false;
  if (target.includes("\\") || /^\/[a-zA-Z]+:/.test(target)) return false;
  return /^\/[a-zA-Z0-9/_-]*$/.test(target);
}
