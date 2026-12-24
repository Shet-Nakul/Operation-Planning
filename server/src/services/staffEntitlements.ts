import prisma from '../models/prisma';
import { recordEntitlementGrant } from './entitlementPeriods';

/**
 * Staff.availableEntitlements: the staff member's copy of their contract's
 * configuration.annualEntitlements, key for key, e.g.
 *   { yearlyEntitledLeaves: 25, yearlyEntitledCMLeaves: 10, monthlyEntitledPayedLeaves: 2,
 *     yearlyEntitledCasualLeaves: 12, yearlyEntitledPreferredShifts: 12 }
 *
 * Server-managed. Copied from the contract when the staff member is created
 * (yearly keys pro-rated, see prorateFirstGrant). When their contract_id changes,
 * see planContractSwitch (entitlementPeriods.ts).
 */
export type Entitlements = Record<string, number>;

/** The contract's annualEntitlements as stored (numeric entries only). */
export function entitlementsFromConfiguration(configuration: unknown): Entitlements {
  const annual = (configuration as any)?.annualEntitlements;
  if (!annual || typeof annual !== 'object' || Array.isArray(annual)) return {};
  const out: Entitlements = {};
  for (const [key, value] of Object.entries(annual as Record<string, unknown>)) {
    if (typeof value === 'number') out[key] = value;
  }
  return out;
}

/**
 * Entitlements for a staff member on the given contract (looked up by its
 * contract_id code within the organization). Unknown or missing contract -> {}.
 */
export async function entitlementsForContract(organizationId: number, contractId: string | null | undefined): Promise<Entitlements> {
  if (!contractId) return {};
  const contract = await prisma.contract.findFirst({
    where: { organization_id: organizationId, contract_id: contractId },
    select: { configuration: true },
  });
  return contract ? entitlementsFromConfiguration(contract.configuration) : {};
}

/**
 * Fill availableEntitlements for staff that don't have any yet (e.g. right after
 * the starter seed loads a fresh database). Never overwrites existing values.
 */
export async function initializeMissingStaffEntitlements(): Promise<number> {
  const staff = await prisma.staff.findMany({
    select: { id: true, organization_id: true, contract_id: true, availableEntitlements: true },
  });
  let updated = 0;
  for (const member of staff) {
    const current = member.availableEntitlements as Record<string, unknown> | null;
    if (current && typeof current === 'object' && Object.keys(current).length) continue;
    const entitlements = await entitlementsForContract(member.organization_id, member.contract_id);
    if (!Object.keys(entitlements).length) continue;
    await prisma.staff.update({ where: { id: member.id }, data: { availableEntitlements: entitlements } });
    await recordEntitlementGrant(prisma, member, entitlements);
    updated++;
  }
  return updated;
}

// ── Deduction on approval ───────────────────────────────────────────────────

/** Inclusive calendar-day count of a request: 2026-07-01..2026-07-05 -> 5. */
export function requestDayCount(startDate: string, endDate: string): number {
  const days = Math.round((Date.parse(endDate) - Date.parse(startDate)) / 86400000) + 1;
  return Number.isFinite(days) && days > 0 ? days : 0;
}

export type EntitlementDeduction =
  | { applied: true; key: string; days: number; before: number; after: number }
  | { applied: false; key: string | null; days: number; reason: 'not-tracked' | 'not-applicable' };

export type DeductionPlan =
  | { ok: true; record: EntitlementDeduction; entitlements: Entitlements | null }
  | { ok: false; key: string; days: number; available: number };

/**
 * What approving this request does to the staff member's availableEntitlements:
 *  - LEAVE: `days` off the leave type's entitlement_key.
 *  - SHIFT (preferred shift, not a swap) still PENDING from before preferred shifts
 *    were auto-approved on apply: `days` off a held PreferredShifts key (see
 *    preferredShiftKeysHeld). New preferred shifts never reach here: they are charged
 *    and approved on apply (planPreferredShiftCharge).
 *  - Shift swaps: nothing.
 * If the key isn't in the staff member's entitlements, the request is approved
 * without a deduction (reason 'not-tracked'). If the balance is too low, ok: false
 * and the approval must be refused.
 */
export function planEntitlementDeduction(
  request: { request_type: string; start_date: string; end_date: string; metadata?: unknown; leave_type?: { entitlement_key?: string | null } | null },
  currentEntitlements: unknown,
): DeductionPlan {
  const days = requestDayCount(request.start_date, request.end_date);
  const isSwap = !!(request.metadata as any)?.swap;
  const current: Entitlements =
    currentEntitlements && typeof currentEntitlements === 'object' && !Array.isArray(currentEntitlements)
      ? { ...(currentEntitlements as Entitlements) }
      : {};

  let key: string | null = null;
  if (request.request_type === 'LEAVE') {
    key = request.leave_type?.entitlement_key ?? null;
  } else if (request.request_type === 'SHIFT' && !isSwap) {
    // Only pending requests from before auto-approval get here.
    const held = preferredShiftKeysHeld(current);
    key = held.find(k => current[k] >= days) ?? held[0] ?? 'yearlyEntitledPreferredShifts';
  } else {
    return { ok: true, record: { applied: false, key: null, days, reason: 'not-applicable' }, entitlements: null };
  }

  if (!key || typeof current[key] !== 'number') {
    return { ok: true, record: { applied: false, key, days, reason: 'not-tracked' }, entitlements: null };
  }
  const before = current[key];
  if (before < days) return { ok: false, key, days, available: before };
  current[key] = before - days;
  return { ok: true, record: { applied: true, key, days, before, after: current[key] }, entitlements: current };
}

// ── Preferred shifts: charged when the staff member applies ────────────────

/** <yearly|monthly>Entitled[Name]PreferredShifts, e.g. yearlyEntitledPreferredShifts, monthlyEntitledNightPreferredShifts. */
export const PREFERRED_SHIFT_KEY_PATTERN = /^(yearly|monthly)Entitled([A-Z][A-Za-z0-9]*)?PreferredShifts$/;
/** Pre-pattern key written by the static-contract screen. */
export const LEGACY_PREFERRED_SHIFT_KEY = 'preferredShiftsPerYear';

export function isPreferredShiftKey(key: string): boolean {
  return PREFERRED_SHIFT_KEY_PATTERN.test(key) || key === LEGACY_PREFERRED_SHIFT_KEY;
}

function asEntitlements(value: unknown): Entitlements {
  return value && typeof value === 'object' && !Array.isArray(value) ? { ...(value as Entitlements) } : {};
}

/**
 * Preferred-shift keys the staff member holds (numeric value), in the order they
 * are used when the request doesn't name one: monthly keys, then yearly keys,
 * then the legacy preferredShiftsPerYear; alphabetical within each group.
 */
export function preferredShiftKeysHeld(currentEntitlements: unknown): string[] {
  const current = asEntitlements(currentEntitlements);
  const rank = (key: string) => (key.startsWith('monthly') ? 0 : key.startsWith('yearly') ? 1 : 2);
  return Object.keys(current)
    .filter(key => isPreferredShiftKey(key) && typeof current[key] === 'number')
    .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

export type PreferredShiftCharge =
  | { ok: true; key: string; days: number; before: number; after: number; entitlements: Entitlements }
  | { ok: false; status: 400 | 409; error: string };

/**
 * Take a preferred-shift request's days (start..end inclusive) off the staff
 * member's availableEntitlements when they apply (the request is then auto-approved).
 *  - `requestedKey` (optional, from the request body) must be a PreferredShifts key the staff member holds.
 *  - Without it: the first held key (monthly, then yearly, then legacy) with enough left.
 * 400 if the staff member holds no such key (or not the requested one); 409 if none has enough left.
 */
export function planPreferredShiftCharge(
  currentEntitlements: unknown,
  startDate: string,
  endDate: string,
  requestedKey?: string,
): PreferredShiftCharge {
  const current = asEntitlements(currentEntitlements);
  const days = requestDayCount(startDate, endDate);
  const held = preferredShiftKeysHeld(current);
  if (requestedKey !== undefined && !held.includes(requestedKey)) {
    return { ok: false, status: 400, error: `${requestedKey} is not in this staff member's availableEntitlements` };
  }
  if (!held.length) {
    return {
      ok: false,
      status: 400,
      error: 'This staff member has no preferred-shift entitlement: availableEntitlements has no <yearly|monthly>Entitled[Name]PreferredShifts key',
    };
  }
  const candidates = requestedKey !== undefined ? [requestedKey] : held;
  const key = candidates.find(k => current[k] >= days);
  if (!key) {
    if (candidates.every(k => current[k] <= 0)) {
      return { ok: false, status: 409, error: `No preferred shifts left (${candidates.map(k => `${k}: ${current[k]}`).join(', ')})` };
    }
    const best = candidates.reduce((a, b) => (current[b] > current[a] ? b : a));
    return {
      ok: false,
      status: 409,
      error: `Not enough preferred shifts left: the request needs ${days} day(s) but ${best} has only ${current[best]}`,
    };
  }
  const before = current[key];
  current[key] = before - days;
  return { ok: true, key, days, before, after: current[key], entitlements: current };
}
