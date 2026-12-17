import { z } from 'zod';

/**
 * Contract.configuration.annualEntitlements is a flat map of entitlement counters.
 * Keys follow the pattern:
 *
 *   <yearly|monthly>Entitled[<Qualifier>]<Leaves|PreferredShifts>
 *
 * e.g. yearlyEntitledLeaves, yearlyEntitledCasualLeaves, yearlyEntitledCMLeaves,
 *      monthlyEntitledPayedLeaves, yearlyEntitledPreferredShifts
 *
 * Values are non-negative integers (a count of leave days / preferred shifts per period).
 */
export const ENTITLEMENT_KEY_PATTERN = /^(yearly|monthly)Entitled([A-Z][A-Za-z0-9]*)?(Leaves|PreferredShifts)$/;

// Pre-pattern keys still written by the static-contract screen in the clients
// (StaticContractCreate.tsx). Accepted so those saves keep working; new code
// should use the pattern keys instead.
export const LEGACY_ENTITLEMENT_KEYS = ['yearlyLeaves', 'preferredShiftsPerYear'] as const;

/** Defaults for the entitlement keys. Also used by the data migration that backfilled existing contracts. */
export const DEFAULT_ANNUAL_ENTITLEMENTS = {
  yearlyEntitledLeaves: 25,
  yearlyEntitledCasualLeaves: 12,
  yearlyEntitledCMLeaves: 10,
  monthlyEntitledPayedLeaves: 2,
  yearlyEntitledPreferredShifts: 12,
};

export const annualEntitlementsSchema = z.record(
  z
    .string()
    .refine(
      (key) => ENTITLEMENT_KEY_PATTERN.test(key) || (LEGACY_ENTITLEMENT_KEYS as readonly string[]).includes(key),
      (key) => ({
        message: `Invalid annualEntitlements key "${key}": must match <yearly|monthly>Entitled[Name]<Leaves|PreferredShifts>, e.g. yearlyEntitledCasualLeaves`,
      }),
    ),
  z.number().int().nonnegative(),
);

/**
 * Contract.configuration stays free-form, except that annualEntitlements (when
 * present) must follow the key pattern above.
 */
export const contractConfigurationSchema = z.any().superRefine((config, ctx) => {
  if (config === null || typeof config !== 'object' || config.annualEntitlements === undefined) return;
  const result = annualEntitlementsSchema.safeParse(config.annualEntitlements);
  if (!result.success) {
    for (const issue of result.error.issues) {
      ctx.addIssue({ ...issue, path: ['annualEntitlements', ...issue.path] });
    }
  }
});

/**
 * LeaveType.entitlement_key: the annualEntitlements key a contract uses for that
 * leave type. Same pattern as above, restricted to the Leaves suffix.
 */
export const LEAVE_ENTITLEMENT_KEY_PATTERN = /^(yearly|monthly)Entitled([A-Z][A-Za-z0-9]*)?Leaves$/;

export const leaveEntitlementKeySchema = z
  .string()
  .regex(
    LEAVE_ENTITLEMENT_KEY_PATTERN,
    'entitlement_key must match <yearly|monthly>Entitled[Name]Leaves, e.g. yearlyEntitledAnnualLeaves or monthlyEntitledPayedLeaves',
  );

/**
 * Derive a yearly entitlement key from a leave type name:
 *   "Annual Leave" -> yearlyEntitledAnnualLeaves
 *   "CM Leave"     -> yearlyEntitledCMLeaves
 *   "Vacation"     -> yearlyEntitledVacationLeaves
 * The first letter of each word is capitalised and the rest is kept as written.
 * Returns null when the name has no ASCII letters/digits left to build a valid key
 * (e.g. non-Latin names); the caller must then supply entitlement_key explicitly.
 */
export function leaveEntitlementKeyFromName(name: string): string | null {
  const stem = name.trim().replace(/\s*leaves?$/i, '');
  const core = stem
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join('');
  // Name had text but none of it usable (e.g. entirely non-Latin): don't collapse to the generic key.
  if (stem && !core) return null;
  const key = `yearlyEntitled${core}Leaves`;
  return LEAVE_ENTITLEMENT_KEY_PATTERN.test(key) ? key : null;
}
