import { Prisma } from '@prisma/client';
import prisma from '../models/prisma';
import { appDay, appToday } from '../config/appTime';

/**
 * Period rules for availableEntitlements top-ups (see entitlementAccrual.ts), and
 * recording of contract grants in the entitlement_accruals ledger.
 *
 * `today` parameters are day values (00:00 UTC of the calendar day in APP_TIMEZONE, see
 * config/appTime.ts); timestamps such as created_at are converted with appDay().
 */

export type PeriodKind = 'monthly' | 'yearly';
type Anchor = { month: number; day: number }; // month 1-12

const JAN_1: Anchor = { month: 1, day: 1 };
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const pad = (n: number) => String(n).padStart(2, '0');
const isoDate = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const daysInMonth = (year: number, month1: number) => new Date(Date.UTC(year, month1, 0)).getUTCDate();

export function periodKindOf(key: string): PeriodKind | null {
  if (key.startsWith('monthly')) return 'monthly';
  if (key.startsWith('yearly') || key.endsWith('PerYear')) return 'yearly';
  return null;
}

/** Anchor (day+month) from an effective_from date string; 1 January if missing/invalid. */
export function anchorFromEffectiveFrom(effectiveFrom: string | null | undefined): Anchor {
  if (!effectiveFrom || !DATE_RE.test(effectiveFrom)) return JAN_1;
  const [, m, d] = effectiveFrom.split('-').map(Number);
  return { month: m, day: d };
}

/**
 * The period `today` falls in, as the start date of the current cycle ("YYYY-MM-DD"):
 *  - monthly: the most recent anchor *day of the month* on or before today
 *    (anchor day 15 -> every 15th; days 29-31 fall on the last day of shorter months)
 *  - yearly:  the most recent anchor *day+month* on or before today
 *    (29 Feb falls on 28 Feb in non-leap years)
 */
export function currentPeriod(kind: PeriodKind, today: Date, anchor: Anchor = JAN_1): string {
  const day0 = startOfDay(today).getTime();
  const year = today.getUTCFullYear();
  const at = (y: number, month1: number) => new Date(Date.UTC(y, month1 - 1, Math.min(anchor.day, daysInMonth(y, month1))));
  if (kind === 'monthly') {
    const month1 = today.getUTCMonth() + 1;
    const thisMonth = at(year, month1);
    if (thisMonth.getTime() <= day0) return isoDate(thisMonth);
    return month1 === 1 ? isoDate(at(year - 1, 12)) : isoDate(at(year, month1 - 1));
  }
  const thisYear = at(year, anchor.month);
  return isoDate(thisYear.getTime() <= day0 ? thisYear : at(year - 1, anchor.month));
}

const startOfDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

export type LeaveTypeInfo = { status: string; effective_from: string };

/**
 * Whether a key is topped up at all today, and for which period.
 * null = skip (no period kind, leave type inactive, or not effective yet).
 */
export function accrualPeriodFor(key: string, today: Date, leaveType: LeaveTypeInfo | undefined): string | null {
  const kind = periodKindOf(key);
  if (!kind) return null;
  if (leaveType) {
    if (String(leaveType.status).toUpperCase() !== 'ACTIVE') return null;
    if (DATE_RE.test(leaveType.effective_from) && leaveType.effective_from > isoDate(today)) return null;
  }
  return currentPeriod(kind, today, leaveType ? anchorFromEffectiveFrom(leaveType.effective_from) : JAN_1);
}

export async function leaveTypesByKey(db: Prisma.TransactionClient | typeof prisma, organizationId: number) {
  const rows = await db.leaveType.findMany({
    where: { organization_id: organizationId },
    select: { entitlement_key: true, status: true, effective_from: true },
  });
  return new Map(rows.map((r) => [r.entitlement_key, r]));
}

/**
 * Record the current period of each key as already granted (no top-up). Called
 * whenever entitlements are copied from a contract onto a staff member.
 */
export async function recordEntitlementGrant(
  db: Prisma.TransactionClient | typeof prisma,
  staff: { id: number; organization_id: number },
  granted: Record<string, number>,
  today: Date = appToday(),
): Promise<void> {
  const keys = Object.keys(granted);
  if (!keys.length) return;
  const types = await leaveTypesByKey(db, staff.organization_id);
  const data = keys.flatMap((key) => {
    const kind = periodKindOf(key);
    if (!kind) return [];
    const lt = types.get(key);
    const period = currentPeriod(kind, today, lt ? anchorFromEffectiveFrom(lt.effective_from) : JAN_1);
    return [{ organization_id: staff.organization_id, staff_id: staff.id, entitlement_key: key, period, kind: 'GRANT', amount: granted[key] }];
  });
  if (data.length) await db.entitlementAccrual.createMany({ data, skipDuplicates: true });
}


// ── Pro-rating the first grant ──────────────────────────────────────────────

/**
 * Months left in the current yearly cycle, counting the month `today` is in:
 * from the current monthly cycle up to the next yearly top-up date.
 *   anchor 1 Jan, joined 10 Aug -> Aug..Dec = 5
 *   anchor 1 Jan, joined 1 Jan  -> 12
 *   anchor 15 Apr, joined 10 Aug -> cycles from 15 Jul .. 15 Mar = 9
 */
export function remainingMonthsInYear(today: Date, anchor: Anchor = JAN_1): number {
  const [yy, ym] = currentPeriod('yearly', today, anchor).split('-').map(Number);
  const [my, mm] = currentPeriod('monthly', today, anchor).split('-').map(Number);
  const elapsed = (my - yy) * 12 + (mm - ym);
  return Math.min(12, Math.max(1, 12 - elapsed));
}

/**
 * Pro-rate a new staff member's yearly entitlements for the part of the year that is
 * left: value × remainingMonths / 12, rounded to the nearest whole number. Monthly
 * keys (and anything that is neither monthly nor yearly) are kept as they are.
 *   joined in August, yearlyEntitledLeaves 20, top-up 1 Jan -> round(20 × 5/12) = 8
 */
export async function prorateFirstGrant(
  db: Prisma.TransactionClient | typeof prisma,
  organizationId: number,
  entitlements: Record<string, number>,
  today: Date = appToday(),
): Promise<Record<string, number>> {
  const keys = Object.keys(entitlements);
  if (!keys.some((k) => periodKindOf(k) === 'yearly')) return { ...entitlements };
  const types = await leaveTypesByKey(db, organizationId);
  const out: Record<string, number> = {};
  for (const key of keys) {
    const value = entitlements[key];
    if (periodKindOf(key) !== 'yearly') { out[key] = value; continue; }
    const lt = types.get(key);
    const months = remainingMonthsInYear(today, lt ? anchorFromEffectiveFrom(lt.effective_from) : JAN_1);
    out[key] = Math.round((value * months) / 12);
  }
  return out;
}

// ── Minimum service before monthly top-ups ──────────────────────────────────

export const MIN_DAYS_BEFORE_MONTHLY_TOP_UP = 28;

/**
 * A month's top-up is skipped entirely when its top-up date (the monthly period's
 * start, "YYYY-MM-DD") is less than 28 days after the staff member joined
 * (Staff.created_at). It is not caught up later in that month.
 *   joined 13 Dec -> 1 Jan is day 19: January skipped; 1 Feb is day 50: topped up.
 */
export function monthlyTopUpAllowed(joinedAt: Date | null | undefined, periodStart: string): boolean {
  if (!joinedAt) return true;
  const start = Date.parse(`${periodStart}T00:00:00Z`);
  const days = Math.floor((start - appDay(joinedAt).getTime()) / 86400000); // joining day in APP_TIMEZONE
  return days >= MIN_DAYS_BEFORE_MONTHLY_TOP_UP;
}

// ── Depleted keys ───────────────────────────────────────────────────────────

/**
 * Remove keys whose balance has reached 0 (or below) and that the staff member's current
 * contract doesn't have: nothing will ever top them up again, so they'd only linger as 0.
 * Keys the current contract has are kept at 0 (they'll be topped up).
 */
export function pruneDepletedKeys(entitlements: Record<string, number>, contractKeys: Iterable<string>): Record<string, number> {
  const keep = new Set(contractKeys);
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(entitlements)) {
    if (value <= 0 && !keep.has(key)) continue;
    out[key] = value;
  }
  return out;
}

// ── Contract change ─────────────────────────────────────────────────────────

/** A contract held for fewer days than this is settled pro-rata when it is changed. */
export const CONTRACT_SETTLEMENT_DAYS = 364;

export type ContractSwitchPlan = {
  /** 'normal': old contract held >= 364 days (or there was none); 'balanced': held < 364 days. */
  mode: 'normal' | 'balanced';
  /** The new availableEntitlements. */
  entitlements: Record<string, number>;
  /** What the new contract added, per key (0 for monthly keys: they start next period). For the ledger. */
  granted: Record<string, number>;
  /** What was taken back from the old contract's yearly keys (balanced mode only). */
  clawedBack: Record<string, number>;
};

/**
 * What changing a staff member's contract does to availableEntitlements.
 *
 * Old contract held for fewer than 364 days (since Staff.contract_assigned_at):
 *   1. Each yearly key of the old contract that was granted / topped up this cycle gives back
 *      the part not yet earned: round(old value × months left in the cycle / 12), counting
 *      the month of the change as not earned. Floored at 0 (overuse is not recovered).
 *        old 10/year, changed after 6 months, 2 used: 8 - round(10 × 6/12) = 3
 *   2. The new contract's yearly keys are added pro-rated the same way:
 *        new 20/year, 6 months left: 3 + round(20 × 6/12) = 13
 * Old contract held for 364 days or more: nothing is taken back and the new contract's
 * yearly values are added in full (12 + 10 = 22).
 * If the staff member had no (known) contract before, the new yearly values are pro-rated
 * like a new joiner's.
 *
 * In both cases monthly keys are not added at the change: this period keeps whatever it
 * already got, and the new contract's monthly value starts at the next top-up.
 * Keys the new contract doesn't have keep their (possibly reduced) balance, or are removed
 * once that balance is 0 (pruneDepletedKeys).
 *
 * `grantedThisCycle` holds `${key}|${period}` for the ledger rows the staff member already
 * has, so a key that was never granted this cycle (e.g. its leave type was inactive) is not
 * taken back.
 */
export function planContractSwitch(args: {
  current: unknown;
  oldValues: Record<string, number>;
  newValues: Record<string, number>;
  assignedAt: Date | null | undefined;
  today: Date;
  types: Map<string, LeaveTypeInfo>;
  grantedThisCycle: Set<string>;
}): ContractSwitchPlan {
  const { oldValues, newValues, assignedAt, today, types, grantedThisCycle } = args;
  const balances: Record<string, number> = {};
  if (args.current && typeof args.current === 'object' && !Array.isArray(args.current)) {
    for (const [k, v] of Object.entries(args.current as Record<string, unknown>)) if (typeof v === 'number') balances[k] = v;
  }
  const anchorOf = (key: string) => {
    const lt = types.get(key);
    return lt ? anchorFromEffectiveFrom(lt.effective_from) : JAN_1;
  };
  const heldDays = assignedAt ? Math.floor((startOfDay(today).getTime() - appDay(assignedAt).getTime()) / 86400000) : Infinity;
  const hadContract = Object.keys(oldValues).length > 0;
  const mode: ContractSwitchPlan['mode'] = hadContract && heldDays < CONTRACT_SETTLEMENT_DAYS ? 'balanced' : 'normal';

  const clawedBack: Record<string, number> = {};
  if (mode === 'balanced') {
    for (const [key, value] of Object.entries(oldValues)) {
      if (periodKindOf(key) !== 'yearly' || !(key in balances)) continue;
      const anchor = anchorOf(key);
      if (!grantedThisCycle.has(`${key}|${currentPeriod('yearly', today, anchor)}`)) continue;
      const unearned = Math.round((value * remainingMonthsInYear(today, anchor)) / 12);
      const after = Math.max(0, balances[key] - unearned);
      clawedBack[key] = balances[key] - after;
      balances[key] = after;
    }
  }

  const prorate = mode === 'balanced' || !hadContract;
  const granted: Record<string, number> = {};
  for (const [key, value] of Object.entries(newValues)) {
    const kind = periodKindOf(key);
    const amount =
      kind === 'monthly' ? 0
      : kind === 'yearly' && prorate ? Math.round((value * remainingMonthsInYear(today, anchorOf(key))) / 12)
      : value;
    granted[key] = amount;
    balances[key] = (balances[key] ?? 0) + amount;
  }
  // A key the new contract doesn't have and that was settled down to 0 is dropped.
  return { mode, entitlements: pruneDepletedKeys(balances, Object.keys(newValues)), granted, clawedBack };
}
