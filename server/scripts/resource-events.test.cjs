require('ts-node').register({ project: require('node:path').join(__dirname, '../tsconfig.json') });
process.env.APP_TIMEZONE = 'Asia/Kolkata';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { diffValues, eventRange, recordResourceEvents } = require('../src/services/resourceEvents');

test('diffValues reports only changed keys, custom fields one by one', () => {
  const before = { status: 'AVAILABLE', variant: 'STANDARD', status_till: null, fields: { bed_id: null, acuity_score: 0 } };
  const after = { status: 'IN_USE', variant: 'STANDARD', status_till: new Date('2027-01-05T06:30:00Z'), fields: { bed_id: 'B-12', acuity_score: 0 } };
  assert.deepEqual(diffValues(before, after, ['status', 'variant', 'status_till', 'fields', 'not_sent']), {
    status: { from: 'AVAILABLE', to: 'IN_USE' },
    status_till: { from: null, to: '2027-01-05T06:30:00.000Z' },
    'fields.bed_id': { from: null, to: 'B-12' },
  });
  assert.deepEqual(diffValues({ attributes: { a: [1, 2] } }, { attributes: { a: [1, 2] } }, ['attributes']), {});
});

test('eventRange: whole days in APP_TIMEZONE (to inclusive), date-times as given, bad input refused', () => {
  const day = eventRange('2027-01-05', '2027-01-05');
  assert.equal(day.gte.toISOString(), '2027-01-04T18:30:00.000Z');
  assert.equal(day.lt.toISOString(), '2027-01-05T18:30:00.000Z');
  const exact = eventRange('2027-01-05T08:00', '2027-01-05T09:00Z');
  assert.equal(exact.gte.toISOString(), '2027-01-05T02:30:00.000Z');
  assert.equal(exact.lte.toISOString(), '2027-01-05T09:00:00.000Z');
  assert.deepEqual(eventRange(undefined, undefined), {});
  assert.throws(() => eventRange('yesterday'), /from must be a date/);
  assert.throws(() => eventRange('2027-01-02', '2027-01-01'), /from must be on or before to/);
});

test('recordResourceEvents skips update events with no changes and stamps the acting user', async () => {
  const written = [];
  const db = { resourceEvent: { createMany: async ({ data }) => { written.push(...data); } } };
  const req = { user: { id: 7 } };
  await recordResourceEvents(db, req, [
    { organization_id: 1, pool_id: 'P', unit_id: 'U', event_type: 'UNIT_UPDATED', changes: {} },
    { organization_id: 1, pool_id: 'P', unit_id: 'U', event_type: 'UNIT_UPDATED', changes: { status: { from: 'A', to: 'B' } }, reason: 'admitted' },
    { organization_id: 1, pool_id: 'P', unit_id: 'U', event_type: 'UNIT_CREATED', details: { source: 'units_added' } },
  ]);
  assert.deepEqual(written.map(e => [e.event_type, e.actor_user_id, e.reason]), [['UNIT_UPDATED', 7, 'admitted'], ['UNIT_CREATED', 7, null]]);
  await recordResourceEvents(db, req, []);
  assert.equal(written.length, 2);
});
