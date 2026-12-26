import type { ServerEmployeeRosteringByDate } from '../services/api-rosterings';
import type { StaffRequest } from '../services/api-staff-requests';
import { entitlementPeriodOf, isPreferredShiftsKey } from './leaveEntitlements';

export function toIsoDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function addIsoDays(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Monday of the week containing the date. */
export function startOfIsoWeek(iso: string): string {
  return addIsoDays(iso, -((new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7));
}

export function isoDatesBetween(start: string, end: string): string[] {
  const dates: string[] = [];
  for (let date = start; date <= end; date = addIsoDays(date, 1)) dates.push(date);
  return dates;
}

/**
 * First date a preferred shift can be requested for: the day after tomorrow. This uses the browser's
 * date; the server applies the same rule in its own time zone and has the final say.
 */
export function earliestPreferredShiftDate(now: Date = new Date()): string {
  return addIsoDays(toIsoDate(now), 2);
}

/** Preferred-shift balances in the order the server spends them: monthly, yearly, then the older key. */
export function preferredShiftKeysHeld(balances: Record<string, number> | null | undefined): string[] {
  const rank = (key: string) => (key.startsWith('monthly') ? 0 : key.startsWith('yearly') ? 1 : 2);
  return Object.keys(balances ?? {})
    .filter(key => isPreferredShiftsKey(key) && Number.isFinite(balances?.[key]))
    .sort((first, second) => rank(first) - rank(second) || first.localeCompare(second));
}

/** monthlyEntitledNightPreferredShifts -> "Monthly Night preferred shifts" */
export function preferredShiftKeyLabel(key: string): string {
  const name = (/^(?:yearly|monthly)Entitled(.*)PreferredShifts$/.exec(key)?.[1] ?? '').replace(/([a-z0-9])([A-Z])/g, '$1 $2');
  return [entitlementPeriodOf(key) === 'monthly' ? 'Monthly' : 'Yearly', name, 'preferred shifts'].filter(Boolean).join(' ');
}

export type PreferredShiftRange = { shift: string; start_date: string; end_date: string; days: number; entitlement_key: string };

/**
 * Turns picked days into the requests to send. One request covers one shift over consecutive days and is
 * charged to a single balance, so a run is also split where one balance runs out and the next takes over.
 * Returns null when the balances can't cover every day.
 */
export function planPreferredShiftRanges(
  selections: Record<string, string>,
  balances: Record<string, number> | null | undefined,
  onlyKey?: string,
): PreferredShiftRange[] | null {
  const keys = preferredShiftKeysHeld(balances).filter(key => !onlyKey || key === onlyKey);
  const remaining = new Map(keys.map(key => [key, balances![key]]));
  const ranges: PreferredShiftRange[] = [];
  for (const date of Object.keys(selections).sort()) {
    const key = keys.find(candidate => remaining.get(candidate)! >= 1);
    if (!key) return null;
    remaining.set(key, remaining.get(key)! - 1);
    const last = ranges[ranges.length - 1];
    if (last && last.shift === selections[date] && last.entitlement_key === key && addIsoDays(last.end_date, 1) === date) {
      last.end_date = date;
      last.days += 1;
    } else {
      ranges.push({ shift: selections[date], start_date: date, end_date: date, days: 1, entitlement_key: key });
    }
  }
  return ranges;
}

/** Leave, or a "Shift Off" request from before time off became leave-only. */
export function isTimeOffRequest(request: StaffRequest): boolean {
  return request.request_category === 'LEAVE' || (!request.metadata?.swap && request.shift === 'O');
}

export function staffRequestTitle(request: StaffRequest): string {
  if (request.metadata?.swap) return 'Shift Swap';
  if (request.request_category === 'LEAVE') return request.leave_type_name || 'Leave';
  if (request.shift === 'O') return 'Shift Off';
  return request.shift ? `Preferred Shift (${request.shift})` : 'Preferred Shift';
}

/**
 * Saved roster with approved time off on top. Preferred shifts and swaps are left out on purpose: the
 * server writes approved swaps into the roster, and a preference only counts once the roster includes it.
 */
export function withApprovedTimeOff(roster: ServerEmployeeRosteringByDate, requests: StaffRequest[]): ServerEmployeeRosteringByDate {
  const merged = { ...roster };
  for (const request of requests) {
    if (request.status !== 'APPROVED' || !isTimeOffRequest(request)) continue;
    for (const date of isoDatesBetween(request.start_date, request.end_date)) {
      merged[date] = { shift: request.request_category === 'LEAVE' ? 'V' : 'O', pool: roster[date]?.pool };
    }
  }
  return merged;
}

const dayCount = (count: number) => `${count} ${count === 1 ? 'day' : 'days'}`;

/** What happened to the roster when a swap was finally approved; empty for swaps approved before this was recorded. */
export function swapRosterOutcome(request: StaffRequest): string {
  const result = request.metadata?.roster_swap;
  if (!result) return '';
  const applied = result.applied_dates?.length ?? 0;
  const waiting = result.not_rostered_dates?.length ?? 0;
  return [
    applied ? `Roster updated for ${dayCount(applied)}.` : '',
    waiting ? `${dayCount(waiting)} not rostered yet; the swap will be used when that month's roster is created.` : '',
  ].filter(Boolean).join(' ');
}

export function swapDecisionMessage(request: StaffRequest): string {
  if (request.status === 'REJECTED') return 'Shift swap rejected.';
  if (request.status === 'PENDING') return 'Shift swap forwarded to hospital admin for final approval.';
  return `Shift swap approved. ${swapRosterOutcome(request)}`.trim();
}
