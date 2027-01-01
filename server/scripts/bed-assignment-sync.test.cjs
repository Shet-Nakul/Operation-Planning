require('ts-node').register({ project: require('node:path').join(__dirname, '../tsconfig.json') });
process.env.APP_TIMEZONE = 'Asia/Kolkata';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { planBedAssignments, shiftWindow } = require('../src/services/bedAssignmentSync');

const at = s => new Date(s); // instants with offsets
const unit = (unit_id, extra = {}) => ({ id: unit_id.length, unit_id, pool_code: 'ICU-BED', status: 'IN_USE', fields: {}, assigned_to: null, assigned_at: null, estimated_release: null, last_released_at: null, ...extra });
// E 06:00-14:00 IST on 2027-01-01 = 00:30Z-08:30Z
const block = (staff_id, beds, start = '2027-01-01T06:00:00+05:30', end = '2027-01-01T14:00:00+05:30') => ({ staff_id, bed_ids: beds, start_at: at(start), end_at: at(end) });
const early = staff_id => ({ staff_id, date: '2027-01-01', start_time: '06:00', end_time: '14:00' });
const now = at('2027-01-01T10:00:00+05:30');

test('shift windows are wall-clock times in APP_TIMEZONE; night shifts end the next day', () => {
  assert.deepEqual(shiftWindow('2027-01-01', '6:00', '14:00'), { start: at('2027-01-01T00:30:00Z'), end: at('2027-01-01T08:30:00Z') });
  assert.deepEqual(shiftWindow('2027-01-01', '22:00', '06:00'), { start: at('2027-01-01T16:30:00Z'), end: at('2027-01-02T00:30:00Z') });
});

test('only staff marked PRESENT get their allocated beds written onto the beds', () => {
  const updates = planBedAssignments(
    [block('S1', ['ICU-01', 'ICU-02']), block('S2', ['ICU-03'])],
    [early('S1')], // S2 has no PRESENT attendance
    [unit('ICU-01'), unit('ICU-02'), unit('ICU-03')], now);
  assert.deepEqual(updates.map(u => [u.unit.unit_id, u.data.assigned_to]), [['ICU-01', 'S1'], ['ICU-02', 'S1']]);
  assert.deepEqual(updates[0].data, { assigned_to: 'S1', assigned_at: at('2027-01-01T06:00:00+05:30'), estimated_release: at('2027-01-01T14:00:00+05:30') });
});

test('a bed already showing the right assignment is not written again', () => {
  const done = unit('ICU-01', { assigned_to: 'S1', assigned_at: at('2027-01-01T06:00:00+05:30'), estimated_release: at('2027-01-01T14:00:00+05:30') });
  assert.deepEqual(planBedAssignments([block('S1', ['ICU-01'])], [early('S1')], [done], now), []);
});

test('at the next block the bed moves to the next PRESENT staff member; when no one is on it, it is cleared', () => {
  const blocks = [block('S1', ['ICU-01']), block('S3', ['ICU-01'], '2027-01-01T14:00:00+05:30', '2027-01-01T22:00:00+05:30')];
  const bed = unit('ICU-01', { assigned_to: 'S1', assigned_at: at('2027-01-01T06:00:00+05:30'), estimated_release: at('2027-01-01T14:00:00+05:30') });
  const late = { staff_id: 'S3', date: '2027-01-01', start_time: '14:00', end_time: '22:00' };
  const next = planBedAssignments(blocks, [early('S1'), late], [bed], at('2027-01-01T14:00:00+05:30'));
  assert.equal(next[0].data.assigned_to, 'S3');
  // S3 not marked PRESENT: the bed is released rather than keep showing S1
  const cleared = planBedAssignments(blocks, [early('S1')], [bed], at('2027-01-01T15:00:00+05:30'));
  assert.deepEqual({ ...cleared[0].data, last_released_at: undefined }, { assigned_to: null, assigned_at: null, estimated_release: null, last_released_at: undefined });
});

test('a night shift that started yesterday still covers an early-morning block; beds in maintenance are left alone', () => {
  const night = { staff_id: 'S4', date: '2026-12-31', start_time: '22:00', end_time: '06:00' };
  const b = block('S4', ['ICU-01', 'ICU-02'], '2027-01-01T00:00:00+05:30', '2027-01-01T06:00:00+05:30');
  const updates = planBedAssignments([b], [night], [unit('ICU-01'), unit('ICU-02', { status: 'MAINTENANCE' })], at('2027-01-01T03:00:00+05:30'));
  assert.deepEqual(updates.map(u => [u.unit.unit_id, u.data.assigned_to]), [['ICU-01', 'S4']]);
});

test('beds can be matched by fields.bed_id as well as unit_id', () => {
  const updates = planBedAssignments([block('S1', ['B-12'])], [early('S1')], [unit('ICU-09', { fields: { bed_id: 'B-12' } })], now);
  assert.equal(updates[0].data.assigned_to, 'S1');
});
