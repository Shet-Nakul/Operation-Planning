export function deriveYearlyLeaveEntitlementKey(name: string): string | null {
  const stem = name.trim().replace(/\s*leaves?$/i, '');
  const core = stem
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join('');
  if (stem && !core) return null;
  const key = `yearlyEntitled${core}Leaves`;
  return /^(yearly|monthly)Entitled([A-Z][A-Za-z0-9]*)?Leaves$/.test(key) ? key : null;
}

export type EntitlementPeriod = 'yearly' | 'monthly';

export const PREFERRED_SHIFTS_KEY = 'yearlyEntitledPreferredShifts';

export function derivePreferredShiftKey(name: string, period: EntitlementPeriod): string | null {
  const trimmed = name.trim();
  if (trimmed && !/^[A-Za-z][A-Za-z0-9]*(?:[\s-]+[A-Za-z0-9]+)*$/.test(trimmed)) return null;
  const stem = trimmed.split(/[\s-]+/).filter(Boolean)
    .map(word => word.charAt(0).toUpperCase() + word.slice(1)).join('');
  return `${period}Entitled${stem}PreferredShifts`;
}

export function deriveLeaveEntitlementKey(name: string, period: EntitlementPeriod): string | null {
  const yearly = deriveYearlyLeaveEntitlementKey(name);
  return yearly ? withEntitlementPeriod(yearly, period) : null;
}

// Swaps only the period prefix so the rest of an existing key stays stable.
export function withEntitlementPeriod(key: string, period: EntitlementPeriod): string {
  return /^(yearly|monthly)Entitled/.test(key) ? key.replace(/^(yearly|monthly)/, period) : key;
}

export function entitlementPeriodOf(key: string | null | undefined): EntitlementPeriod | null {
  if (!key) return null;
  if (key.startsWith('monthly')) return 'monthly';
  if (key.startsWith('yearly') || key === 'preferredShiftsPerYear') return 'yearly';
  return null;
}

export function isPreferredShiftsKey(key: string): boolean {
  return key.endsWith('PreferredShifts') || key === 'preferredShiftsPerYear';
}

export function entitlementUnit(key: string): string {
  if (isPreferredShiftsKey(key)) return entitlementPeriodOf(key) === 'monthly' ? 'credits/month' : 'credits/year';
  return entitlementPeriodOf(key) === 'monthly' ? 'days/month' : 'days/year';
}

type LeaveTypeLike = { name: string; entitlement_key?: string | null; status?: string | null };

export function entitlementLabel(key: string, leaveTypes: LeaveTypeLike[] = []): string {
  const leaveType = leaveTypes.find(item => item.entitlement_key === key);
  if (leaveType) return leaveType.name;
  if (key === 'preferredShiftsPerYear') return 'Preferred shift credits (older format)';
  if (isPreferredShiftsKey(key)) {
    const name = /^(?:yearly|monthly)Entitled(.*)PreferredShifts$/.exec(key)?.[1]
      ?.replace(/([a-z0-9])([A-Z])/g, '$1 $2');
    return name ? `${name} preferred shift credits` : 'Preferred shift credits';
  }
  if (key === 'yearlyLeaves') return 'Yearly leaves (older format)';
  return key;
}

export const LEAVE_ENTITLEMENT_KEY_PATTERN = /^(yearly|monthly)Entitled([A-Z][A-Za-z0-9]*)?Leaves$/;

export function isLegacyEntitlementKey(key: string): boolean {
  return (LEGACY_ENTITLEMENT_KEYS as readonly string[]).includes(key);
}

function isActive(leaveType: LeaveTypeLike): boolean {
  return String(leaveType.status ?? 'ACTIVE').toUpperCase() !== 'INACTIVE';
}

// Preferred-shift credits are spent by shift requests; leave balances need an active leave type.
export function isRequestableEntitlement(key: string, leaveTypes: LeaveTypeLike[]): boolean {
  if (isPreferredShiftsKey(key)) return true;
  return leaveTypes.some(item => item.entitlement_key === key && isActive(item));
}

export type EntitlementStatus = 'linked' | 'inactive' | 'unlinked' | 'legacy' | 'preferred-shifts';

export function entitlementStatus(key: string, leaveTypes: LeaveTypeLike[]): EntitlementStatus {
  if (isPreferredShiftsKey(key)) return 'preferred-shifts';
  const leaveType = leaveTypes.find(item => item.entitlement_key === key);
  if (leaveType) return isActive(leaveType) ? 'linked' : 'inactive';
  return isLegacyEntitlementKey(key) ? 'legacy' : 'unlinked';
}

/** How many contracts include each entitlement key. */
export function contractUsageByKey(contracts: Array<{ configuration?: unknown }>): Map<string, number> {
  const usage = new Map<string, number>();
  for (const contract of contracts) {
    for (const key of Object.keys(readAnnualEntitlements(contract.configuration))) {
      usage.set(key, (usage.get(key) ?? 0) + 1);
    }
  }
  return usage;
}

/** Leave keys found on contracts that no leave type uses yet, so a leave type can be linked to them. */
export function unlinkedContractLeaveKeys(
  contracts: Array<{ configuration?: unknown }>,
  leaveTypes: LeaveTypeLike[],
): Array<{ key: string; contracts: number }> {
  const linked = new Set(leaveTypes.map(item => item.entitlement_key).filter(Boolean));
  return [...contractUsageByKey(contracts)]
    .filter(([key]) => LEAVE_ENTITLEMENT_KEY_PATTERN.test(key) && !linked.has(key))
    .map(([key, count]) => ({ key, contracts: count }))
    .sort((a, b) => a.key.localeCompare(b.key));
}

export const ENTITLEMENT_KEY_PATTERN =
  /^(yearly|monthly)Entitled([A-Z][A-Za-z0-9]*)?(Leaves|PreferredShifts)$/;

export const LEGACY_ENTITLEMENT_KEYS = [
  'yearlyLeaves',
  'preferredShiftsPerYear',
] as const;

export function isEntitlementKey(key: string): boolean {
  return ENTITLEMENT_KEY_PATTERN.test(key) ||
    (LEGACY_ENTITLEMENT_KEYS as readonly string[]).includes(key);
}

export function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

export function inclusiveCalendarDays(startDate: string, endDate: string): number {
  if (!startDate || !endDate || startDate > endDate) return 0;
  const start = Date.parse(`${startDate}T00:00:00Z`);
  const end = Date.parse(`${endDate}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
  return Math.floor((end - start) / 86400000) + 1;
}

export function lastLeaveDate(startDate: string, balance: number | null): string | undefined {
  if (!startDate || balance === null || !Number.isFinite(balance) || balance < 1) return undefined;
  const date = new Date(`${startDate}T00:00:00Z`);
  if (!Number.isFinite(date.getTime())) return undefined;
  date.setUTCDate(date.getUTCDate() + Math.floor(balance) - 1);
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : undefined;
}

export function formatEntitlementKeyLabel(key: string): string {
  const match = key.match(/^(?:yearly|monthly)Entitled(.+)Leaves$/);
  if (!match) return key;
  return match[1].replace(/([a-z])([A-Z])/g, '$1 $2');
}

export function readAnnualEntitlements(
  configuration: unknown,
  fallbackKeys: string[] = [],
): Record<string, number> {
  const cfg = configuration && typeof configuration === 'object'
    ? configuration as Record<string, unknown>
    : {};
  const annual = cfg.annualEntitlements && typeof cfg.annualEntitlements === 'object'
    ? cfg.annualEntitlements as Record<string, unknown>
    : {};
  const result: Record<string, number> = {};

  for (const [key, value] of Object.entries(annual)) {
    if (isEntitlementKey(key) && isNonNegativeInteger(value)) result[key] = value;
  }

  const legacy = cfg.entitlements && typeof cfg.entitlements === 'object'
    ? cfg.entitlements as Record<string, unknown>
    : {};
  if (isNonNegativeInteger(legacy.leaves) && result.yearlyEntitledLeaves === undefined) {
    result.yearlyEntitledLeaves = legacy.leaves;
  }
  if (isNonNegativeInteger(legacy.credits) && result.yearlyEntitledPreferredShifts === undefined) {
    result.yearlyEntitledPreferredShifts = legacy.credits;
  }

  for (const key of fallbackKeys) {
    if (isEntitlementKey(key) && result[key] === undefined) result[key] = 0;
  }
  return result;
}
