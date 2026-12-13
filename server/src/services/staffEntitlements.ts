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
 *  - SHIFT (preferred shift, not a swap): `days` off yearlyEntitledPreferredShifts
 *    (or the legacy static key preferredShiftsPerYear).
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
    key = 'yearlyEntitledPreferredShifts' in current ? 'yearlyEntitledPreferredShifts'
      : 'preferredShiftsPerYear' in current ? 'preferredShiftsPerYear'
      : 'yearlyEntitledPreferredShifts';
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
