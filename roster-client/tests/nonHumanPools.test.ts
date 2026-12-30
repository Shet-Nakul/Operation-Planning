import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBlockBookings, buildWeeklyTemplate, nextUnitNumber, summarizePools, unitIds, weekDraftFrom } from '../src/lib/nonHumanPools';
import { addRenewableUnits, createRenewablePool, updateRenewablePoolHours, updateRenewableUnit, type RenewablePool } from '../src/services/api-resource-status';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

test('weekly availability is sorted, omits closed days and rejects bad ranges', () => {
  const draft = weekDraftFrom({ monday: { hours: [['13:00', '17:00'], ['08:00', '12:00']] }, tuesday: { hours: [] } });
  assert.deepEqual(buildWeeklyTemplate(draft), { monday: { hours: [['08:00', '12:00'], ['13:00', '17:00']] } });
  const monday = (...ranges: Array<[string, string]>) => () => buildWeeklyTemplate(weekDraftFrom({ monday: { hours: ranges } }));
  assert.throws(monday(['08:00', '12:00'], ['11:59', '13:00']), /overlap on Monday/);
  assert.throws(monday(['17:00', '08:00']), /before end time on Monday/);
  assert.throws(monday(['', '']), /every range on Monday/);
  assert.doesNotThrow(monday(['08:00', '12:00'], ['12:00', '13:00']));
});

test('unit blocks reject date ranges that would block nothing and drop blank reasons', () => {
  assert.throws(() => buildBlockBookings([], [{ type: 'date_range', from: '2026-01-05', to: '2026-01-05' }]), /later date/);
  assert.throws(() => buildBlockBookings([], [{ type: 'date_range', from: '2026-01-05', to: '' }]), /both dates/);
  const blocks = buildBlockBookings(
    [{ type: 'weekly', day: 'friday', start: '08:00', end: '09:00', reason: '  ' }, { type: 'weekly', day: 'monday', start: '08:00', end: '09:00', reason: ' Cleaning ' }],
    [{ type: 'date_range', from: '2026-01-05', to: '2026-01-06' }],
  );
  assert.deepEqual(JSON.parse(JSON.stringify(blocks)), [
    { type: 'weekly', day: 'monday', start: '08:00', end: '09:00', reason: 'Cleaning' },
    { type: 'weekly', day: 'friday', start: '08:00', end: '09:00' },
    { type: 'date_range', from: '2026-01-05', to: '2026-01-06' },
  ]);
});

test('new unit numbers continue after the highest unit with exactly the same prefix', () => {
  const existing = ['ICU-01', 'ICU-09', 'ICU-A-40', 'ICU2-50', 'BED-99'];
  assert.deepEqual(unitIds('ICU', 2, nextUnitNumber('ICU', existing)), ['ICU-10', 'ICU-11']);
  assert.equal(nextUnitNumber('WARD', existing), 1);
});

test('the summary counts units across pools and handles no pools', () => {
  const pool = (values: Partial<RenewablePool>) => values as RenewablePool;
  const summary = summarizePools([
    pool({ pool_name: 'ICU', unit_count: 10, in_use: 9, available: 1, in_maintenance: 0, utilization_rate: 0.9 }),
    pool({ pool_name: 'Rooms', unit_count: 10, in_use: 0, available: 8, in_maintenance: 2, utilization_rate: 0 }),
  ]);
  assert.deepEqual({ ...summary, highDemand: summary.highDemand.map(item => item.pool_name) },
    { units: 20, inUse: 9, available: 9, maintenance: 2, utilization: 45, highDemand: ['ICU'] });
  assert.equal(summarizePools([]).utilization, 0);
});

test('pool and unit changes use the renewable resource endpoints', async () => {
  const requests: unknown[] = [];
  globalThis.fetch = async (input, init) => {
    requests.push([init?.method, String(input), JSON.parse(String(init?.body))]);
    return Response.json({ pool_id: 'ICU-BED-1' });
  };
  const pool = { organization_id: 42, pool_name: 'ICU Bed Pool', resource_type: 'BED' as const, total_capacity: 2 };
  assert.equal((await createRenewablePool(pool)).pool_id, 'ICU-BED-1');
  await updateRenewablePoolHours('p/1', {});
  await addRenewableUnits('p/1', [{ unit_id: 'ICU-03', variant: 'STANDARD' }]);
  await updateRenewableUnit('u/1', { status: 'MAINTENANCE', status_till: null });
  assert.deepEqual(requests, [
    ['POST', '/api/resources/pools', pool],
    ['PUT', '/api/resources/pools/p%2F1/weekly_template', { weekly_template: {} }],
    ['POST', '/api/resources/pools/p%2F1/units', { units: [{ unit_id: 'ICU-03', variant: 'STANDARD' }] }],
    ['PATCH', '/api/resources/units/u%2F1', { status: 'MAINTENANCE', status_till: null }],
  ]);
});
