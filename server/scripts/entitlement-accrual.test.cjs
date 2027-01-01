require('ts-node').register({ project: require('node:path').join(__dirname, '../tsconfig.json') });
process.env.APP_TIMEZONE = 'UTC'; // the tests compute dates in UTC
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const prisma = require('../src/models/prisma').default;
const { periodKindOf, currentPeriod, accrualPeriodFor, remainingMonthsInYear, prorateFirstGrant } = require('../src/services/entitlementPeriods');
const { runEntitlementAccrual } = require('../src/services/entitlementAccrual');

const d = iso => new Date(`${iso}T00:01:00Z`);

test('period kind comes from the key', () => {
  assert.equal(periodKindOf('monthlyEntitledPayedLeaves'), 'monthly');
  assert.equal(periodKindOf('yearlyEntitledCMLeaves'), 'yearly');
  assert.equal(periodKindOf('yearlyLeaves'), 'yearly');
  assert.equal(periodKindOf('preferredShiftsPerYear'), 'yearly');
  assert.equal(periodKindOf('somethingElse'), null);
});

test('monthly period starts on the most recent anchor day of the month', () => {
  // No leave type / effective_from on the 1st -> every 1st.
  assert.equal(currentPeriod('monthly', d('2027-01-01')), '2027-01-01');
  assert.equal(currentPeriod('monthly', d('2027-01-31')), '2027-01-01');
  // effective_from day 15 -> every 15th.
  const day15 = { month: 4, day: 15 };
  assert.equal(currentPeriod('monthly', d('2027-03-14'), day15), '2027-02-15');
  assert.equal(currentPeriod('monthly', d('2027-03-15'), day15), '2027-03-15');
  assert.equal(currentPeriod('monthly', d('2027-01-10'), day15), '2026-12-15'); // across the year boundary
  // Day 31 falls on the last day of shorter months.
  const day31 = { month: 1, day: 31 };
  assert.equal(currentPeriod('monthly', d('2027-02-28'), day31), '2027-02-28');
  assert.equal(currentPeriod('monthly', d('2027-03-30'), day31), '2027-02-28');
  assert.equal(currentPeriod('monthly', d('2027-03-31'), day31), '2027-03-31');
});

test('yearly period starts on the most recent anchor date', () => {
  const april15 = { month: 4, day: 15 };
  assert.equal(currentPeriod('yearly', d('2027-04-14'), april15), '2026-04-15');
  assert.equal(currentPeriod('yearly', d('2027-04-15'), april15), '2027-04-15');
  assert.equal(currentPeriod('yearly', d('2027-12-31'), april15), '2027-04-15');
  assert.equal(currentPeriod('yearly', d('2027-03-01'), { month: 2, day: 29 }), '2027-02-28'); // non-leap year
  assert.equal(currentPeriod('yearly', d('2028-03-01'), { month: 2, day: 29 }), '2028-02-29');
});

test('inactive or not-yet-effective leave types are skipped; others use their effective date', () => {
  const today = d('2027-06-01');
  assert.equal(accrualPeriodFor('yearlyEntitledCasualLeaves', today, { status: 'INACTIVE', effective_from: '2026-01-01' }), null);
  assert.equal(accrualPeriodFor('yearlyEntitledCasualLeaves', today, { status: 'ACTIVE', effective_from: '2027-07-01' }), null);
  assert.equal(accrualPeriodFor('yearlyEntitledCasualLeaves', today, { status: 'ACTIVE', effective_from: '2026-03-10' }), '2027-03-10');
  assert.equal(accrualPeriodFor('monthlyEntitledPayedLeaves', today, { status: 'active', effective_from: '2026-01-01' }), '2027-06-01');
  assert.equal(accrualPeriodFor('monthlyEntitledPayedLeaves', today, { status: 'ACTIVE', effective_from: '2026-01-20' }), '2027-05-20');
  // No leave type behind the key: yearly on 1 January.
  assert.equal(accrualPeriodFor('yearlyEntitledPreferredShifts', today, undefined), '2027-01-01');
});

// ── Full run against an in-memory prisma mock ──────────────────────────────
let staff, ledger, leaveTypes;
beforeEach(() => {
  staff = [{ id: 1, organization_id: 1, staff_id: 'S-1', contract_id: 'C-1', availableEntitlements: { yearlyEntitledCasualLeaves: 12, monthlyEntitledPayedLeaves: 2, yearlyEntitledPreferredShifts: 12, yearlyEntitledCMLeaves: 10 } }];
  ledger = [];
  leaveTypes = [
    { entitlement_key: 'yearlyEntitledCasualLeaves', status: 'ACTIVE', effective_from: '2026-01-01' },
    { entitlement_key: 'monthlyEntitledPayedLeaves', status: 'ACTIVE', effective_from: '2026-01-01' },
    { entitlement_key: 'yearlyEntitledCMLeaves', status: 'INACTIVE', effective_from: '2026-01-01' },
  ];
  prisma.contract.findMany = async () => [{ organization_id: 1, contract_id: 'C-1', configuration: { annualEntitlements: { yearlyEntitledCasualLeaves: 12, monthlyEntitledPayedLeaves: 2, yearlyEntitledPreferredShifts: 12, yearlyEntitledCMLeaves: 10 } } }];
  prisma.staff.findMany = async () => staff;
  prisma.staff.findUniqueOrThrow = async ({ where }) => staff.find(s => s.id === where.id);
  prisma.staff.update = async ({ where, data }) => Object.assign(staff.find(s => s.id === where.id), data);
  prisma.leaveType.findMany = async () => leaveTypes;
  prisma.$transaction = async fn => fn(prisma);
  prisma.$queryRaw = async () => [];
  prisma.entitlementAccrual.createMany = async ({ data }) => {
    let count = 0;
    for (const row of data) {
      if (ledger.some(r => r.staff_id === row.staff_id && r.entitlement_key === row.entitlement_key && r.period === row.period)) continue;
      ledger.push(row); count++;
    }
    return { count };
  };
});

test('1 January: monthly + yearly active keys are topped up once; inactive leave type is not', async () => {
  // Baseline grant recorded for December 2026 / year 2026.
  ledger.push(
    { staff_id: 1, entitlement_key: 'monthlyEntitledPayedLeaves', period: '2026-12-01' },
    { staff_id: 1, entitlement_key: 'yearlyEntitledCasualLeaves', period: '2026-01-01' },
    { staff_id: 1, entitlement_key: 'yearlyEntitledPreferredShifts', period: '2026-01-01' },
  );
  assert.equal(await runEntitlementAccrual(d('2027-01-01')), 3);
  assert.deepEqual(staff[0].availableEntitlements, { yearlyEntitledCasualLeaves: 24, monthlyEntitledPayedLeaves: 4, yearlyEntitledPreferredShifts: 24, yearlyEntitledCMLeaves: 10 });
  // Running again the same day (or after a restart) adds nothing.
  assert.equal(await runEntitlementAccrual(d('2027-01-01')), 0);
  // Later in January: still nothing new. 1 February: only the monthly key.
  assert.equal(await runEntitlementAccrual(d('2027-01-20')), 0);
  assert.equal(await runEntitlementAccrual(d('2027-02-01')), 1);
  assert.equal(staff[0].availableEntitlements.monthlyEntitledPayedLeaves, 6);
  assert.equal(staff[0].availableEntitlements.yearlyEntitledCasualLeaves, 24);
});

test('the period of a grant is not topped up again', async () => {
  ledger.push(
    { staff_id: 1, entitlement_key: 'monthlyEntitledPayedLeaves', period: '2026-12-01' },
    { staff_id: 1, entitlement_key: 'yearlyEntitledCasualLeaves', period: '2026-01-01' },
    { staff_id: 1, entitlement_key: 'yearlyEntitledPreferredShifts', period: '2026-01-01' },
  );
  assert.equal(await runEntitlementAccrual(d('2026-12-20')), 0);
  assert.equal(staff[0].availableEntitlements.monthlyEntitledPayedLeaves, 2);
});

test('a monthly leave type effective on the 15th is topped up on the 15th, not the 1st', async () => {
  leaveTypes[1].effective_from = '2026-01-15';
  ledger.push(
    { staff_id: 1, entitlement_key: 'monthlyEntitledPayedLeaves', period: '2026-12-15' },
    { staff_id: 1, entitlement_key: 'yearlyEntitledCasualLeaves', period: '2026-01-01' },
    { staff_id: 1, entitlement_key: 'yearlyEntitledPreferredShifts', period: '2027-01-01' },
    { staff_id: 1, entitlement_key: 'yearlyEntitledCasualLeaves', period: '2027-01-01' },
  );
  assert.equal(await runEntitlementAccrual(d('2027-01-01')), 0);
  assert.equal(await runEntitlementAccrual(d('2027-01-14')), 0);
  assert.equal(await runEntitlementAccrual(d('2027-01-15')), 1);
  assert.equal(staff[0].availableEntitlements.monthlyEntitledPayedLeaves, 4);
  assert.equal(await runEntitlementAccrual(d('2027-01-31')), 0);
});

test('remaining months in the yearly cycle, counting the joining month', () => {
  assert.equal(remainingMonthsInYear(d('2027-08-10')), 5);   // Aug..Dec
  assert.equal(remainingMonthsInYear(d('2027-08-01')), 5);
  assert.equal(remainingMonthsInYear(d('2027-01-01')), 12);
  assert.equal(remainingMonthsInYear(d('2027-12-31')), 1);
  const apr15 = { month: 4, day: 15 };
  assert.equal(remainingMonthsInYear(d('2027-08-10'), apr15), 9);  // cycles 15 Jul .. 15 Mar
  assert.equal(remainingMonthsInYear(d('2027-04-15'), apr15), 12);
  assert.equal(remainingMonthsInYear(d('2027-04-14'), apr15), 1);
});

test('first grant pro-rates yearly keys only, rounded to whole days', async () => {
  prisma.leaveType.findMany = async () => [{ entitlement_key: 'yearlyEntitledCasualLeaves', status: 'ACTIVE', effective_from: '2026-04-15' }];
  const granted = await prorateFirstGrant(prisma, 1, {
    yearlyEntitledLeaves: 20,          // no leave type -> 1 Jan: 20 x 5/12 = 8.33 -> 8
    yearlyEntitledCasualLeaves: 12,    // 15 Apr: 12 x 9/12 = 9
    yearlyEntitledPreferredShifts: 12, // 12 x 5/12 = 5
    monthlyEntitledPayedLeaves: 2,     // monthly: unchanged
  }, d('2027-08-10'));
  assert.deepEqual(granted, { yearlyEntitledLeaves: 8, yearlyEntitledCasualLeaves: 9, yearlyEntitledPreferredShifts: 5, monthlyEntitledPayedLeaves: 2 });
  // Joining on the top-up date gets the full year.
  assert.deepEqual(await prorateFirstGrant(prisma, 1, { yearlyEntitledLeaves: 20 }, d('2027-01-01')), { yearlyEntitledLeaves: 20 });
});

test('a month whose top-up date is within 28 days of joining is skipped entirely', async () => {
  staff[0].created_at = new Date('2026-12-13T09:00:00Z');
  ledger.push(
    { staff_id: 1, entitlement_key: 'monthlyEntitledPayedLeaves', period: '2026-12-01' },
    { staff_id: 1, entitlement_key: 'yearlyEntitledCasualLeaves', period: '2026-01-01' },
    { staff_id: 1, entitlement_key: 'yearlyEntitledPreferredShifts', period: '2026-01-01' },
  );
  // 1 Jan is day 19 -> yearly keys only; January's monthly top-up is skipped...
  assert.equal(await runEntitlementAccrual(d('2027-01-01')), 2);
  assert.equal(staff[0].availableEntitlements.monthlyEntitledPayedLeaves, 2);
  assert.equal(staff[0].availableEntitlements.yearlyEntitledCasualLeaves, 24);
  // ...and not caught up later in January.
  assert.equal(await runEntitlementAccrual(d('2027-01-10')), 0);
  assert.equal(await runEntitlementAccrual(d('2027-01-31')), 0);
  assert.equal(staff[0].availableEntitlements.monthlyEntitledPayedLeaves, 2);
  // 1 Feb is day 50 -> topped up, and on schedule from then on.
  assert.equal(await runEntitlementAccrual(d('2027-02-01')), 1);
  assert.equal(staff[0].availableEntitlements.monthlyEntitledPayedLeaves, 4);
});

test('the 28-day check uses the top-up date, so day 28 exactly is allowed', () => {
  const { monthlyTopUpAllowed } = require('../src/services/entitlementPeriods');
  const joined = new Date('2027-01-04T15:00:00Z');
  assert.equal(monthlyTopUpAllowed(joined, '2027-02-01'), true);   // 28 days
  assert.equal(monthlyTopUpAllowed(new Date('2027-01-05T00:00:00Z'), '2027-02-01'), false); // 27 days
  assert.equal(monthlyTopUpAllowed(null, '2027-02-01'), true);
});

// ── Contract change (planContractSwitch) ───────────────────────────────────
const { planContractSwitch } = require('../src/services/entitlementPeriods');
const sw = (over) => planContractSwitch({
  current: {}, oldValues: {}, newValues: {}, assignedAt: d('2026-01-01'), today: d('2026-07-01'),
  types: new Map(), grantedThisCycle: new Set(['yearlyEntitledLeaves|2026-01-01', 'yearlyEntitledCMLeaves|2026-01-01', 'monthlyEntitledPayedLeaves|2026-07-01']),
  ...over,
});

test('contract held 6 months: unearned part taken back, new yearly value pro-rated', () => {
  // 10/year, held Jan-Jun, 2 used -> balance 8. Earned 5, so 8 - 5 = 3; new contract 20/year -> +10.
  const p = sw({ current: { yearlyEntitledLeaves: 8 }, oldValues: { yearlyEntitledLeaves: 10 }, newValues: { yearlyEntitledLeaves: 20 } });
  assert.equal(p.mode, 'balanced');
  assert.deepEqual(p.clawedBack, { yearlyEntitledLeaves: 5 });
  assert.deepEqual(p.entitlements, { yearlyEntitledLeaves: 13 });
  assert.deepEqual(p.granted, { yearlyEntitledLeaves: 10 });
});

test('the user example: 10/year, 6 months, 2 used -> 3, then only keys the new contract has are topped up', () => {
  const p = sw({
    current: { yearlyEntitledLeaves: 8, yearlyEntitledCMLeaves: 10 },
    oldValues: { yearlyEntitledLeaves: 10, yearlyEntitledCMLeaves: 10 },
    newValues: { yearlyEntitledCMLeaves: 12 },
  });
  assert.equal(p.entitlements.yearlyEntitledLeaves, 3); // not in the new contract: stays reduced
  assert.equal(p.entitlements.yearlyEntitledCMLeaves, 10 - 5 + 6);
});

test('overuse is floored at 0, not recovered', () => {
  // 7 of 10 used, only 5 earned -> 3 - 5 -> 0.
  const p = sw({ current: { yearlyEntitledLeaves: 3 }, oldValues: { yearlyEntitledLeaves: 10 }, newValues: { yearlyEntitledLeaves: 0 } });
  assert.equal(p.entitlements.yearlyEntitledLeaves, 0); // new contract has the key: kept at 0
  assert.equal(p.clawedBack.yearlyEntitledLeaves, 3);
  // New contract doesn't have the key: settled to 0 -> removed.
  const gone = sw({ current: { yearlyEntitledLeaves: 3, yearlyEntitledCMLeaves: 9 }, oldValues: { yearlyEntitledLeaves: 10, yearlyEntitledCMLeaves: 10 }, newValues: {} });
  assert.equal('yearlyEntitledLeaves' in gone.entitlements, false);
  assert.equal(gone.entitlements.yearlyEntitledCMLeaves, 4); // 9 - 5, not 0: kept
});

test('contract held 364 days or more: nothing taken back, new yearly value added in full', () => {
  const p = sw({ assignedAt: d('2025-07-02'), current: { yearlyEntitledCMLeaves: 12 }, oldValues: { yearlyEntitledCMLeaves: 10 }, newValues: { yearlyEntitledCMLeaves: 10 } });
  assert.equal(p.mode, 'normal');
  assert.deepEqual(p.entitlements, { yearlyEntitledCMLeaves: 22 });
  // 363 days -> still balanced
  assert.equal(sw({ assignedAt: d('2025-07-03'), oldValues: { yearlyEntitledCMLeaves: 10 } }).mode, 'balanced');
});

test('monthly keys are not added at the change; they start next period', () => {
  for (const assignedAt of [d('2026-01-01'), d('2024-01-01')]) {
    const p = sw({ assignedAt, current: { monthlyEntitledPayedLeaves: 2 }, oldValues: { monthlyEntitledPayedLeaves: 2 }, newValues: { monthlyEntitledPayedLeaves: 3, monthlyEntitledCasualLeaves: 1 } });
    assert.deepEqual(p.entitlements, { monthlyEntitledPayedLeaves: 2, monthlyEntitledCasualLeaves: 0 });
    assert.deepEqual(p.granted, { monthlyEntitledPayedLeaves: 0, monthlyEntitledCasualLeaves: 0 });
  }
});

test('a key never granted this cycle is not taken back; first contract is pro-rated like a joiner', () => {
  const notGranted = sw({ grantedThisCycle: new Set(), current: { yearlyEntitledLeaves: 8 }, oldValues: { yearlyEntitledLeaves: 10 } });
  assert.equal(notGranted.entitlements.yearlyEntitledLeaves, 8);
  const first = sw({ oldValues: {}, newValues: { yearlyEntitledLeaves: 20 } });
  assert.equal(first.mode, 'normal');
  assert.equal(first.entitlements.yearlyEntitledLeaves, 10);
});

test('stay across a yearly top-up: only the current cycle is settled', () => {
  // Assigned Sep 2026, topped up in full on 1 Jan 2027, changed 1 Mar 2027: Mar-Dec (10 months) unearned.
  const p = sw({
    assignedAt: d('2026-09-01'), today: d('2027-03-01'), grantedThisCycle: new Set(['yearlyEntitledLeaves|2027-01-01']),
    current: { yearlyEntitledLeaves: 12 }, oldValues: { yearlyEntitledLeaves: 12 }, newValues: { yearlyEntitledLeaves: 24 },
  });
  assert.equal(p.clawedBack.yearlyEntitledLeaves, 10);
  assert.equal(p.entitlements.yearlyEntitledLeaves, 2 + 20);
});

test('top-ups only touch keys already in the staff availableEntitlements', async () => {
  // yearlyEntitledPreferredShifts is in the contract but not in the staff member's balance.
  staff[0].availableEntitlements = { yearlyEntitledCasualLeaves: 12, monthlyEntitledPayedLeaves: 2 };
  ledger.push({ staff_id: 1, entitlement_key: 'monthlyEntitledPayedLeaves', period: '2026-12-01' }, { staff_id: 1, entitlement_key: 'yearlyEntitledCasualLeaves', period: '2026-01-01' });
  assert.equal(await runEntitlementAccrual(d('2027-01-01')), 2);
  assert.deepEqual(staff[0].availableEntitlements, { yearlyEntitledCasualLeaves: 24, monthlyEntitledPayedLeaves: 4 });
  assert.equal(ledger.some(r => r.entitlement_key === 'yearlyEntitledPreferredShifts'), false); // no ledger row either
});

test('pruneDepletedKeys drops only 0-balance keys the contract does not have', () => {
  const { pruneDepletedKeys } = require('../src/services/entitlementPeriods');
  assert.deepEqual(pruneDepletedKeys({ a: 0, b: 0, c: 3 }, ['b']), { b: 0, c: 3 });
});
