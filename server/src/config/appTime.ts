/**
 * The application's time zone, used everywhere the server needs "today" or "now":
 * cron schedules, entitlement periods, the preferred-shift date rule, rostering month
 * selection, planning execution time, resource availability "right now", defaults.
 *
 * Set APP_TIMEZONE to an IANA name (e.g. Asia/Kolkata). Unset or invalid → UTC.
 *
 * Conventions:
 *  - Timestamps (created_at, …) are stored as real instants (UTC in the database). Only the
 *    calendar day / wall-clock time derived from them uses the app time zone.
 *  - A calendar day is passed around as a Date at 00:00 UTC of that day ("day value"), so the
 *    existing getUTC* / Date.UTC arithmetic on it keeps working: appToday(), appDay().
 *  - Datetime strings without an offset ("2027-01-10T08:00") are wall-clock times in the app
 *    time zone: parseAppDateTime().
 */
import logger from './logger';

let resolvedFor: string | undefined;
let resolved = 'UTC';

/** The configured IANA time zone (validated; UTC when unset or invalid). */
export function appTimeZone(): string {
  const configured = (process.env.APP_TIMEZONE || '').trim();
  if (configured === resolvedFor) return resolved;
  resolvedFor = configured;
  resolved = 'UTC';
  if (configured) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: configured });
      resolved = configured;
    } catch {
      logger.warn(`APP_TIMEZONE "${configured}" is not a valid IANA time zone; using UTC`);
    }
  }
  return resolved;
}

type Parts = { year: number; month: number; day: number; hour: number; minute: number; second: number; weekday: number };
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    const options: Intl.DateTimeFormatOptions = {
      hourCycle: 'h23', weekday: 'short',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    };
    try {
      formatter = new Intl.DateTimeFormat('en-US', { ...options, timeZone });
    } catch {
      formatter = new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' }); // invalid name: UTC
    }
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

/** Wall-clock parts of an instant in the app time zone (weekday 0 = Sunday). */
export function appClockParts(at: Date = new Date(), timeZone: string = appTimeZone()): Parts {
  const parts = Object.fromEntries(formatterFor(timeZone).formatToParts(at).map(p => [p.type, p.value]));
  return {
    year: Number(parts.year), month: Number(parts.month), day: Number(parts.day),
    hour: Number(parts.hour), minute: Number(parts.minute), second: Number(parts.second),
    weekday: WEEKDAYS.indexOf(parts.weekday),
  };
}

const pad = (n: number) => String(n).padStart(2, '0');

/** The calendar day of an instant in the app time zone, as a day value (00:00 UTC of that day). */
export function appDay(at: Date, timeZone: string = appTimeZone()): Date {
  const p = appClockParts(at, timeZone);
  return new Date(Date.UTC(p.year, p.month - 1, p.day));
}

/** Today in the app time zone, as a day value (00:00 UTC of that day). */
export function appToday(now: Date = new Date(), timeZone: string = appTimeZone()): Date {
  return appDay(now, timeZone);
}

/** "YYYY-MM-DD" of an instant in the app time zone. */
export function appDateString(at: Date = new Date(), timeZone: string = appTimeZone()): string {
  const p = appClockParts(at, timeZone);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

/** "HH:mm" wall-clock time of an instant in the app time zone. */
export function appTimeString(at: Date = new Date(), timeZone: string = appTimeZone()): string {
  const p = appClockParts(at, timeZone);
  return `${pad(p.hour)}:${pad(p.minute)}`;
}

/** "YYYY-MM-DDTHH:mm" (no offset) of an instant in the app time zone. */
export function appDateTimeString(at: Date = new Date(), timeZone: string = appTimeZone()): string {
  return `${appDateString(at, timeZone)}T${appTimeString(at, timeZone)}`;
}

/**
 * Parse a datetime string. With an offset ("Z", "+05:30", "-04:00") it's taken as is; without one
 * it's a wall-clock time in the app time zone. A bare date is midnight in the app time zone.
 */
export function parseAppDateTime(value: string, timeZone: string = appTimeZone()): Date {
  const text = value.trim();
  if (/(Z|[+-]\d{2}:?\d{2})$/i.test(text)) return new Date(text);
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(text);
  if (!m) return new Date(NaN);
  const [, y, mo, d, h = '0', mi = '0', s = '0'] = m;
  const asUtc = Date.UTC(+y, +mo - 1, +d, +h, +mi, +s);
  // Offset of the zone at that moment; re-check once to handle DST transitions.
  const offsetAt = (instant: number) => {
    const p = appClockParts(new Date(instant), timeZone);
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - instant;
  };
  let instant = asUtc - offsetAt(asUtc);
  instant = asUtc - offsetAt(instant);
  return new Date(instant);
}
