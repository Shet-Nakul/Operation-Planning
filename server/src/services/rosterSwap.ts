import { Prisma } from '@prisma/client';

/**
 * Applying an approved shift swap directly to the stored roster (Rostering rows), without a solver run.
 *
 * The roster is stored three ways and all three are kept in step:
 *   employee_centric[staffId][date]      = { pool, shift }
 *   pool_centric[poolId][date][shift]    = [staffId, ...]
 *   date_centric[date][poolId][shift]    = [staffId, ...]
 *
 * A swap exchanges the two staff members' whole assignment (pool + shift) on each date, so every pool keeps
 * the same coverage: the requester works the colleague's shift in the colleague's pool, and vice versa.
 */

type JsonMap = Record<string, any>;
export type RosterViews = { employee_centric: Prisma.JsonValue; pool_centric: Prisma.JsonValue; date_centric: Prisma.JsonValue };
export type RosterEntry = { pool: string | null; shift: string } | null;
export type SwapMismatch = { date: string; requester: RosterEntry; colleague: RosterEntry };

const object = (value: unknown): JsonMap =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonMap) : {};
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value ?? {}));

function entryOf(employees: JsonMap, staffId: string, date: string): RosterEntry {
  const entry = object(object(employees[staffId])[date]);
  if (typeof entry.shift !== 'string') return null;
  return { pool: typeof entry.pool === 'string' ? entry.pool : null, shift: entry.shift };
}

function removeFrom(views: { pool_centric: JsonMap; date_centric: JsonMap }, staffId: string, entry: NonNullable<RosterEntry>, date: string) {
  if (!entry.pool) return;
  for (const list of [views.pool_centric[entry.pool]?.[date]?.[entry.shift], views.date_centric[date]?.[entry.pool]?.[entry.shift]]) {
    if (Array.isArray(list)) {
      const index = list.indexOf(staffId);
      if (index >= 0) list.splice(index, 1);
    }
  }
}

function addTo(views: { pool_centric: JsonMap; date_centric: JsonMap }, staffId: string, entry: NonNullable<RosterEntry>, date: string) {
  if (!entry.pool) return;
  const byPool = ((views.pool_centric[entry.pool] ??= {})[date] ??= {});
  const byDate = ((views.date_centric[date] ??= {})[entry.pool] ??= {});
  for (const shifts of [byPool, byDate]) {
    const list: string[] = Array.isArray(shifts[entry.shift]) ? shifts[entry.shift] : (shifts[entry.shift] = []);
    if (!list.includes(staffId)) list.push(staffId);
  }
}

/**
 * Swap `requester` and `colleague` on `dates` in one month's roster views (inputs are not modified).
 * On each date the requester must be rostered on `requesterShift` and the colleague on `colleagueShift`;
 * dates where that doesn't hold are returned as mismatches and nothing is changed when there are any.
 */
export function swapInRosterViews(
  views: RosterViews,
  swap: { requester: string; colleague: string; requesterShift: string; colleagueShift: string; dates: string[] },
): { ok: true; views: { employee_centric: JsonMap; pool_centric: JsonMap; date_centric: JsonMap } } | { ok: false; mismatches: SwapMismatch[] } {
  const next = {
    employee_centric: clone(object(views.employee_centric)),
    pool_centric: clone(object(views.pool_centric)),
    date_centric: clone(object(views.date_centric)),
  };
  const mismatches: SwapMismatch[] = [];
  const pairs: Array<{ date: string; a: NonNullable<RosterEntry>; b: NonNullable<RosterEntry> }> = [];
  for (const date of swap.dates) {
    const a = entryOf(next.employee_centric, swap.requester, date);
    const b = entryOf(next.employee_centric, swap.colleague, date);
    if (!a || !b || a.shift !== swap.requesterShift || b.shift !== swap.colleagueShift) mismatches.push({ date, requester: a, colleague: b });
    else pairs.push({ date, a, b });
  }
  if (mismatches.length) return { ok: false, mismatches };

  for (const { date, a, b } of pairs) {
    removeFrom(next, swap.requester, a, date);
    removeFrom(next, swap.colleague, b, date);
    next.employee_centric[swap.requester][date] = { ...next.employee_centric[swap.requester][date], pool: b.pool, shift: b.shift };
    next.employee_centric[swap.colleague][date] = { ...next.employee_centric[swap.colleague][date], pool: a.pool, shift: a.shift };
    addTo(next, swap.requester, b, date);
    addTo(next, swap.colleague, a, date);
  }
  return { ok: true, views: next };
}

/** Inclusive list of YYYY-MM-DD dates from start to end. */
export function datesBetween(start: string, end: string): string[] {
  const dates: string[] = [];
  const current = new Date(`${start}T00:00:00Z`);
  const stop = new Date(`${end}T00:00:00Z`);
  while (current <= stop) {
    dates.push(current.toISOString().slice(0, 10));
    current.setUTCDate(current.getUTCDate() + 1);
  }
  return dates;
}

/** Dates grouped by their roster row (year, month). */
export function datesByMonth(dates: string[]): Array<{ year: number; month: number; dates: string[] }> {
  const groups = new Map<string, { year: number; month: number; dates: string[] }>();
  for (const date of dates) {
    const key = date.slice(0, 7);
    if (!groups.has(key)) groups.set(key, { year: Number(date.slice(0, 4)), month: Number(date.slice(5, 7)), dates: [] });
    groups.get(key)!.dates.push(date);
  }
  return [...groups.values()];
}
