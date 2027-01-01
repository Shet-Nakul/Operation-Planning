require('ts-node').register({ project: require('node:path').join(__dirname, '../tsconfig.json') });
const { test } = require('node:test');
const assert = require('node:assert/strict');
const u = require('../src/utils/unitFields');

const defs = u.readUnitFields([
  { key: 'bed_id', type: 'string' },
  { key: 'acuity_score', type: 'number', default: 0 },
  { key: 'beds', type: 'integer' },
  { key: 'ventilated', type: 'boolean' },
  { key: 'admitted_on', type: 'date' },
  { key: 'admitted_at', type: 'datetime' },
  { key: 'isolation', type: 'enum', options: ['NONE', 'CONTACT'], default: 'NONE' },
]);

test('definitions: snake_case keys, known types, enum options, valid defaults, no duplicates', () => {
  assert.equal(defs.length, 7);
  for (const bad of [
    [{ key: 'Bed ID', type: 'string' }],
    [{ key: 'x', type: 'text' }],
    [{ key: 'x', type: 'enum' }],
    [{ key: 'x', type: 'string', options: ['a'] }],
    [{ key: 'x', type: 'integer', default: 1.5 }],
    [{ key: 'x', type: 'enum', options: ['A'], default: 'B' }],
    [{ key: 'x', type: 'string' }, { key: 'x', type: 'number' }],
    [{ key: 'x', type: 'string', extra: true }],
  ]) assert.equal(u.unitFieldsSchema.safeParse(bad).success, false, JSON.stringify(bad));
});

test('new units get every field with its default or null', () => {
  assert.deepEqual(u.defaultUnitFieldValues(defs), {
    bed_id: null, acuity_score: 0, beds: null, ventilated: null, admitted_on: null, admitted_at: null, isolation: 'NONE',
  });
});

test('values are type-checked, unknown keys refused, null clears, other values kept', () => {
  const ok = u.mergeUnitFieldValues(defs, { bed_id: 'B-1', acuity_score: 2 }, {
    acuity_score: 3.5, beds: 2, ventilated: true, admitted_on: '2027-01-05', admitted_at: '2027-01-05T08:30', bed_id: null,
  });
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.values.bed_id, null);
  assert.equal(ok.values.acuity_score, 3.5);
  assert.equal(ok.values.isolation, 'NONE');
  const bad = u.mergeUnitFieldValues(defs, {}, {
    acuity_score: '3', beds: 1.2, ventilated: 'yes', admitted_on: '2027-02-30', admitted_at: 'tomorrow', isolation: 'AIR', patient: 'P',
  });
  assert.equal(bad.errors.length, 7);
  assert.match(bad.errors.join(' '), /fields\.patient is not defined/);
  assert.deepEqual(u.mergeUnitFieldValues(defs, {}, ['x']).errors, ['fields must be an object of { key: value }']);
});

test('changing definitions drops removed fields, adds new ones with defaults, and reports values that no longer fit', () => {
  const next = u.readUnitFields([{ key: 'acuity_score', type: 'integer' }, { key: 'ward_note', type: 'string', default: '-' }]);
  assert.deepEqual(u.remapUnitFieldValues(next, { bed_id: 'B-1', acuity_score: 3 }), { values: { acuity_score: 3, ward_note: '-' }, conflicts: [] });
  assert.deepEqual(u.remapUnitFieldValues(next, { acuity_score: 3.5 }).conflicts, ['acuity_score']);
});
