import type { Prisma } from '@prisma/client';

type JsonMap = { [key: string]: Prisma.JsonValue };
type RosterViews = { employee_centric: Prisma.JsonValue; pool_centric: Prisma.JsonValue; date_centric: Prisma.JsonValue };

function object(value: Prisma.JsonValue | undefined): JsonMap {
  const result: JsonMap = {};
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [key, entry] of Object.entries(value)) {
      if (entry !== undefined) result[key] = entry;
    }
  }
  return result;
}

export function mergeRosteringViews(existing: RosterViews, incoming: RosterViews, poolIds: string[]) {
  const dates = new Set(Object.values(object(incoming.employee_centric)).flatMap(assignments => Object.keys(object(assignments))));
  const pools = { ...object(existing.pool_centric) };
  const byDate = { ...object(existing.date_centric) };
  for (const poolId of poolIds) {
    const days = { ...object(pools[poolId]) };
    dates.forEach(date => { delete days[date]; });
    pools[poolId] = days;
  }
  for (const date of dates) {
    const assignments = { ...object(byDate[date]) };
    poolIds.forEach(poolId => { delete assignments[poolId]; });
    byDate[date] = assignments;
  }
  const merge = (previous: Prisma.JsonValue, next: Prisma.JsonValue): JsonMap => {
    const result = { ...object(previous) };
    for (const [key, values] of Object.entries(object(next))) {
      result[key] = { ...object(result[key]), ...object(values) };
    }
    return result;
  };
  return {
    employee_centric: merge(existing.employee_centric, incoming.employee_centric),
    pool_centric: merge(pools, incoming.pool_centric),
    date_centric: merge(byDate, incoming.date_centric),
  };
}

const DATE_KEY = /^(\d{4})-(\d{2})-\d{2}$/;

/**
 * Splits a solver result into one set of views per calendar month ("YYYY-MM"), by the date keys of each view:
 * employee_centric[staff][date], pool_centric[pool][date], date_centric[date]. A key that isn't a date is kept
 * in `fallbackMonth` (the run's start month) so nothing is lost.
 */
export function splitRosteringViewsByMonth(views: RosterViews, fallbackMonth: string): Map<string, { employee_centric: JsonMap; pool_centric: JsonMap; date_centric: JsonMap }> {
  const months = new Map<string, { employee_centric: JsonMap; pool_centric: JsonMap; date_centric: JsonMap }>();
  const monthOf = (key: string) => {
    const match = DATE_KEY.exec(key);
    return match ? `${match[1]}-${match[2]}` : fallbackMonth;
  };
  const bucket = (month: string) => {
    let entry = months.get(month);
    if (!entry) { entry = { employee_centric: {}, pool_centric: {}, date_centric: {} }; months.set(month, entry); }
    return entry;
  };
  for (const view of ['employee_centric', 'pool_centric'] as const) {
    for (const [owner, days] of Object.entries(object(views[view]))) {
      const entries = Object.entries(object(days));
      if (!entries.length) { bucket(fallbackMonth)[view][owner] = {}; continue; }
      for (const [date, value] of entries) {
        const target = bucket(monthOf(date))[view];
        target[owner] = { ...object(target[owner]), [date]: value };
      }
    }
  }
  for (const [date, value] of Object.entries(object(views.date_centric))) {
    bucket(monthOf(date)).date_centric[date] = value;
  }
  return months;
}
