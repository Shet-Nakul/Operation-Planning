import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canDeleteStaffRequest, type StaffRequest } from '../src/services/api-staff-requests';
import {
  deriveYearlyLeaveEntitlementKey,
  isNonNegativeInteger,
  readAnnualEntitlements,
  inclusiveCalendarDays,
  lastLeaveDate,
  formatEntitlementKeyLabel,
  deriveLeaveEntitlementKey,
  withEntitlementPeriod,
  entitlementPeriodOf,
  entitlementLabel,
  entitlementUnit,
  entitlementStatus,
  isRequestableEntitlement,
  unlinkedContractLeaveKeys,
  derivePreferredShiftKey,
} from '../src/lib/leaveEntitlements';

test('derives yearly leave entitlement keys from leave type names', () => {
  assert.equal(deriveYearlyLeaveEntitlementKey('Annual Leave'), 'yearlyEntitledAnnualLeaves');
  assert.equal(deriveYearlyLeaveEntitlementKey('CM Leave'), 'yearlyEntitledCMLeaves');
  assert.equal(deriveYearlyLeaveEntitlementKey('Vacation'), 'yearlyEntitledVacationLeaves');
});

test('does not derive a key when the name has no usable ASCII letters or digits', () => {
  assert.equal(deriveYearlyLeaveEntitlementKey('休暇'), null);
});

test('loads modern, legacy, and catalog entitlement keys without losing values', () => {
  const entitlements = readAnnualEntitlements({
    annualEntitlements: {
      yearlyEntitledAnnualLeaves: 25,
      yearlyLeaves: 20,
      monthlyEntitledPayedLeaves: 2,
    },
  }, ['yearlyEntitledSickLeaves', 'yearlyEntitledPreferredShifts']);

  assert.deepEqual(entitlements, {
    yearlyEntitledAnnualLeaves: 25,
    yearlyLeaves: 20,
    monthlyEntitledPayedLeaves: 2,
    yearlyEntitledSickLeaves: 0,
    yearlyEntitledPreferredShifts: 0,
  });
});

test('loads legacy cfg.entitlements values when annualEntitlements is absent', () => {
  assert.deepEqual(readAnnualEntitlements({
    entitlements: { leaves: 25, credits: 12 },
  }), {
    yearlyEntitledLeaves: 25,
    yearlyEntitledPreferredShifts: 12,
  });
});

test('accepts only non-negative integer values', () => {
  assert.equal(isNonNegativeInteger(0), true);
  assert.equal(isNonNegativeInteger(12), true);
  assert.equal(isNonNegativeInteger(-1), false);
  assert.equal(isNonNegativeInteger(1.5), false);
  assert.equal(isNonNegativeInteger('12'), false);
});

test('calculates inclusive calendar-day estimates', () => {
  assert.equal(inclusiveCalendarDays('2026-12-14', '2026-12-14'), 1);
  assert.equal(inclusiveCalendarDays('2026-12-14', '2026-12-18'), 5);
  assert.equal(inclusiveCalendarDays('', '2026-12-18'), 0);
  assert.equal(inclusiveCalendarDays('2026-12-18', '2026-12-14'), 0);
});

test('limits leave end dates to the available inclusive calendar days', () => {
  assert.equal(lastLeaveDate('2026-12-31', 1), '2026-12-31');
  assert.equal(lastLeaveDate('2026-12-31', 2), '2027-01-01');
  assert.equal(lastLeaveDate('2028-02-28', 2), '2028-02-29');
  assert.equal(lastLeaveDate('2026-12-31', 0), undefined);
  assert.equal(lastLeaveDate('2026-12-31', null), undefined);
  assert.equal(lastLeaveDate('', 1), undefined);
});

test('formats entitlement keys for readable fallback labels', () => {
  assert.equal(formatEntitlementKeyLabel('yearlyEntitledAnnualLeaves'), 'Annual');
  assert.equal(formatEntitlementKeyLabel('monthlyEntitledPayedLeaves'), 'Payed');
});

test('generates leave entitlement keys for the chosen period', () => {
  assert.equal(deriveLeaveEntitlementKey('Annual Leave', 'yearly'), 'yearlyEntitledAnnualLeaves');
  assert.equal(deriveLeaveEntitlementKey('Paid Leave', 'monthly'), 'monthlyEntitledPaidLeaves');
  assert.equal(deriveLeaveEntitlementKey('休暇', 'monthly'), null);
});

test('creates named and unnamed preferred shift keys for either period', () => {
  assert.equal(derivePreferredShiftKey('', 'monthly'), 'monthlyEntitledPreferredShifts');
  assert.equal(derivePreferredShiftKey('Night Shift', 'yearly'), 'yearlyEntitledNightShiftPreferredShifts');
  assert.equal(derivePreferredShiftKey('1 Night', 'monthly'), null);
  assert.equal(derivePreferredShiftKey('Night!', 'yearly'), null);
  assert.equal(entitlementUnit('monthlyEntitledNightPreferredShifts'), 'credits/month');
  assert.equal(entitlementLabel('monthlyEntitledNightPreferredShifts'), 'Night preferred shift credits');
});

test('switching period keeps the rest of an existing key, independent of renames', () => {
  assert.equal(withEntitlementPeriod('yearlyEntitledAnnualLeaves', 'monthly'), 'monthlyEntitledAnnualLeaves');
  assert.equal(withEntitlementPeriod('monthlyEntitledPayedLeaves', 'monthly'), 'monthlyEntitledPayedLeaves');
  assert.equal(entitlementPeriodOf('monthlyEntitledPayedLeaves'), 'monthly');
  assert.equal(entitlementPeriodOf('yearlyLeaves'), 'yearly');
});

test('labels entitlements by leave type name with preferred-shift fallback', () => {
  const leaveTypes = [{ name: 'Holiday Leave', entitlement_key: 'yearlyEntitledAnnualLeaves' }];
  assert.equal(entitlementLabel('yearlyEntitledAnnualLeaves', leaveTypes), 'Holiday Leave');
  assert.equal(entitlementLabel('yearlyEntitledPreferredShifts', leaveTypes), 'Preferred shift credits');
  assert.equal(entitlementLabel('yearlyEntitledUnknownLeaves', leaveTypes), 'yearlyEntitledUnknownLeaves');
  assert.equal(entitlementUnit('monthlyEntitledPaidLeaves'), 'days/month');
  assert.equal(entitlementUnit('yearlyEntitledPreferredShifts'), 'credits/year');
});

test('lists contract leave keys that no leave type is linked to', () => {
  const contracts = [
    { configuration: { annualEntitlements: { yearlyEntitledLeaves: 25, yearlyEntitledCasualLeaves: 12, yearlyEntitledPreferredShifts: 12 } } },
    { configuration: { annualEntitlements: { yearlyLeaves: 28, yearlyEntitledCasualLeaves: 12, monthlyEntitledPayedLeaves: 2 } } },
  ];
  const leaveTypes = [{ name: 'Annual Leave', entitlement_key: 'yearlyEntitledLeaves' }];
  assert.deepEqual(unlinkedContractLeaveKeys(contracts, leaveTypes), [
    { key: 'monthlyEntitledPayedLeaves', contracts: 1 },
    { key: 'yearlyEntitledCasualLeaves', contracts: 2 },
  ]);
});

test('classifies contract entitlements for requestability', () => {
  const leaveTypes = [
    { name: 'Annual Leave', entitlement_key: 'yearlyEntitledLeaves', status: 'ACTIVE' },
    { name: 'Paid Leave', entitlement_key: 'monthlyEntitledPayedLeaves', status: 'INACTIVE' },
  ];
  assert.equal(entitlementStatus('yearlyEntitledLeaves', leaveTypes), 'linked');
  assert.equal(entitlementStatus('monthlyEntitledPayedLeaves', leaveTypes), 'inactive');
  assert.equal(entitlementStatus('yearlyEntitledCasualLeaves', leaveTypes), 'unlinked');
  assert.equal(entitlementStatus('yearlyLeaves', leaveTypes), 'legacy');
  assert.equal(entitlementStatus('preferredShiftsPerYear', leaveTypes), 'preferred-shifts');
  assert.equal(isRequestableEntitlement('yearlyEntitledLeaves', leaveTypes), true);
  assert.equal(isRequestableEntitlement('monthlyEntitledPayedLeaves', leaveTypes), false);
  assert.equal(isRequestableEntitlement('yearlyEntitledCasualLeaves', leaveTypes), false);
  assert.equal(isRequestableEntitlement('yearlyEntitledPreferredShifts', leaveTypes), true);
});

test('pending withdrawal is available only to the requester', () => {
  const base = {
    id: '00000000-0000-4000-8000-000000000012',
    status: 'PENDING',
    metadata: { requested_by: 42 },
  } as unknown as StaffRequest;

  assert.equal(canDeleteStaffRequest(base, 42), true);
  assert.equal(canDeleteStaffRequest(base, 99), false);
  assert.equal(canDeleteStaffRequest({ ...base, status: 'APPROVED' } as unknown as StaffRequest, 42), false);
  assert.equal(canDeleteStaffRequest({ ...base, status: 'REJECTED' } as unknown as StaffRequest, 42), false);
});
