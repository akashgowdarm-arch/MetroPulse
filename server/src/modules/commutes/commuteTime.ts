import { AppError } from "../../middleware/errorHandler.js";
import { getIstDateContext } from "../../services/metroProviders.js";

/** Validates an IANA timezone identifier via native Intl.DateTimeFormat. */
export function assertValidIanaTimezone(timezone: string): string {
  const tz = timezone.trim();
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz }).format(new Date(0));
    return tz;
  } catch {
    throw new AppError(`Invalid IANA timezone '${timezone}'.`, 400, "INVALID_TIMEZONE");
  }
}

/** Parses YYYY-MM-DD strictly (rejecting Feb 29 on non-leap years, Apr 31, etc.). */
export function parseStrictLocalDate(localDate: string): {
  year: number;
  month: number;
  day: number;
} {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(localDate.trim());
  if (!match) {
    throw new AppError(`Invalid YYYY-MM-DD local date '${localDate}'.`, 400, "INVALID_LOCAL_DATE");
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const check = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    throw new AppError(
      `Calendar date '${localDate}' does not exist.`,
      400,
      "NONEXISTENT_LOCAL_DATE"
    );
  }
  return { year, month, day };
}

export function parseLocalTimeHHMM(hhmm: string): { hour: number; minute: number } {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm.trim());
  if (!match) {
    throw new AppError(`Invalid HH:mm local time '${hhmm}'.`, 400, "INVALID_LOCAL_TIME");
  }
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

export function addDaysLocalDate(localDate: string, deltaDays: number): string {
  const { year, month, day } = parseStrictLocalDate(localDate);
  const dt = new Date(Date.UTC(year, month - 1, day + deltaDays, 12, 0, 0));
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function diffDaysLocalDate(startDateLocal: string, endDateLocal: string): number {
  const s = parseStrictLocalDate(startDateLocal);
  const e = parseStrictLocalDate(endDateLocal);
  const sMs = Date.UTC(s.year, s.month - 1, s.day);
  const eMs = Date.UTC(e.year, e.month - 1, e.day);
  return Math.round((eMs - sMs) / 86_400_000);
}

/** Weekday integer: 0=Sunday, 1=Monday, ..., 6=Saturday for a strict local calendar date. */
export function getWeekdayOfLocalDate(localDate: string): number {
  const { year, month, day } = parseStrictLocalDate(localDate);
  return new Date(Date.UTC(year, month - 1, day, 12, 0, 0)).getUTCDay();
}

function formatZonedParts(utcDate: Date, timeZone: string) {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const map: Record<string, string> = {};
  for (const part of fmt.formatToParts(utcDate)) {
    if (part.type !== "literal") map[part.type] = part.value;
  }
  return {
    localDate: `${map.year}-${map.month}-${map.day}`,
    localTime: `${map.hour}:${map.minute}`,
  };
}

/**
 * Converts a local wall-clock date + HH:mm in an IANA timezone to a UTC Date.
 * Uses exact +05:30 arithmetic for Asia/Kolkata (fixed, no DST) and verifies nonexistent/ambiguous
 * DST wall-clock times for any future IANA zone rather than silently shifting times.
 */
export function zonedWallClockToUtc(
  localDate: string,
  hhmm: string,
  timezone = "Asia/Kolkata"
): { utcDate: Date; serviceDateIst: string } {
  const tz = assertValidIanaTimezone(timezone);
  const { year, month, day } = parseStrictLocalDate(localDate);
  const { hour, minute } = parseLocalTimeHHMM(hhmm);

  let utcDate: Date;
  if (tz === "Asia/Kolkata") {
    // Fixed UTC+05:30 offset cleanly converts YYYY-MM-DD HH:mm across month/year/leap boundaries
    const ms = Date.UTC(year, month - 1, day, hour, minute, 0) - 330 * 60_000;
    utcDate = new Date(ms);
  } else {
    // Generic DST-aware probe: check +-1h/-24h candidates and reject nonexistent/ambiguous wall times
    const naiveUtcMs = Date.UTC(year, month - 1, day, hour, minute, 0);
    const targetTime = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
    const matches: number[] = [];
    for (let offsetMin = -14 * 60; offsetMin <= 14 * 60; offsetMin += 15) {
      const candidate = new Date(naiveUtcMs - offsetMin * 60_000);
      const formatted = formatZonedParts(candidate, tz);
      if (formatted.localDate === localDate && formatted.localTime === targetTime) {
        if (!matches.includes(candidate.getTime())) matches.push(candidate.getTime());
      }
    }
    if (matches.length === 0) {
      throw new AppError(
        `Nonexistent local wall-clock time ${localDate} ${hhmm} in ${tz}.`,
        400,
        "NONEXISTENT_WALL_TIME"
      );
    }
    if (matches.length > 1) {
      throw new AppError(
        `Ambiguous DST wall-clock time ${localDate} ${hhmm} in ${tz}; explicit resolution required.`,
        400,
        "AMBIGUOUS_WALL_TIME"
      );
    }
    utcDate = new Date(matches[0]);
  }

  const ist = getIstDateContext(utcDate);
  return { utcDate, serviceDateIst: ist.serviceDateIst };
}

/** Enumerates matching local calendar dates inclusive within [startDateLocal, endDateLocal]. */
export function expandEligibleLocalDates(params: {
  startDateLocal: string;
  endDateLocal: string;
  weekdays: number[];
  horizonEndLocal?: string;
}): string[] {
  const daysSpan = diffDaysLocalDate(params.startDateLocal, params.endDateLocal);
  if (daysSpan < 0) {
    throw new AppError("End date cannot precede start date.", 400, "INVALID_DATE_RANGE");
  }
  const effectiveEnd =
    params.horizonEndLocal && diffDaysLocalDate(params.horizonEndLocal, params.endDateLocal) > 0
      ? params.horizonEndLocal
      : params.endDateLocal;

  const effectiveSpan = diffDaysLocalDate(params.startDateLocal, effectiveEnd);
  if (effectiveSpan < 0) return [];

  const weekdaySet = new Set(params.weekdays);
  const dates: string[] = [];
  for (let i = 0; i <= effectiveSpan; i += 1) {
    const dt = addDaysLocalDate(params.startDateLocal, i);
    if (weekdaySet.has(getWeekdayOfLocalDate(dt))) {
      dates.push(dt);
    }
  }
  return dates;
}
