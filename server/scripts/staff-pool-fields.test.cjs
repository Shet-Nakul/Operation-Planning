require('ts-node').register({ project: require('node:path').join(__dirname, '../tsconfig.json') });
const test = require('node:test');
const assert = require('node:assert');
const f = require('../src/utils/staffPoolFields');

const defs = new Map([
  ['ICU-RN', [{ key: 'badge_no', label: 'Badge', type: 'string', default: 'NONE' }, { key: 'overtime_rate', type: 'float', default: 1.5 }]],
  ['ER-RN', [{ key: 'overtime_rate', type: 'float', default: 2 }, { key: 'on_call_days', type: 'number', default: 4 }]],
  ['CLEAN', [{ key: 'overtime_rate', type: 'string', default: 'x' }]],
]);

test('definitions: key, label, type string/float/number, default type-checked', () => {
  assert.ok(f.staffFieldsSchema.safeParse([{ key: 'badge_no', label: 'Badge', type: 'string', default: 'B' }, { key: 'rate', type: 'float', default: 1.25 }, { key: 'days', type: 'number', default: 3 }]).success);
  const bad = f.staffFieldsSchema.safeParse([
    { key: 'Bad Key', type: 'string' }, { key: 'rate', type: 'decimal' }, { key: 'days', type: 'number', default: 2.5 },
    { key: 'x', type: 'string', default: 1 }, { key: 'x', type: 'string' }, { key: 'y', type: 'string', extra: 1 },
  ]);
  assert.ok(!bad.success);
  const msgs = bad.error.issues.map(i => i.message).join(' | ');
  for (const part of ['snake_case', 'string, float or number', 'whole number', 'must be a string', 'Unrecognized key']) assert.match(msgs, new RegExp(part));
  const dup = f.staffFieldsSchema.safeParse([{ key: 'x', type: 'string' }, { key: 'x', type: 'float' }]);
  assert.match(dup.error.issues[0].message, /more than once/);
});

test('assigning a pool adds its fields with the defaults', () => {
  const r = f.resolveStaffPoolFields({ poolIds: ['ICU-RN'], definitionsByPool: defs, existing: {} });
  assert.deepStrictEqual(r.values, { badge_no: 'NONE', overtime_rate: 1.5 });
});

test('a key already held from another pool is not added again and keeps its value', () => {
  const start = { badge_no: 'B-12', overtime_rate: 1.75 };
  const r = f.resolveStaffPoolFields({ poolIds: ['ICU-RN', 'ER-RN'], definitionsByPool: defs, existing: start });
  assert.deepStrictEqual(r.values, { badge_no: 'B-12', overtime_rate: 1.75, on_call_days: 4 });
  assert.deepStrictEqual(Object.keys(r.values).length, 3);
  assert.strictEqual(r.owned.find(o => o.key === 'overtime_rate').pool_id, 'ICU-RN');
});

test('two new pools with the same key at once: the first pool defines it', () => {
  const r = f.resolveStaffPoolFields({ poolIds: ['ER-RN', 'ICU-RN'], definitionsByPool: defs, existing: {} });
  assert.deepStrictEqual(r.values, { overtime_rate: 2, on_call_days: 4, badge_no: 'NONE' });
});

test('unassigning a pool removes its keys unless another assigned pool has them', () => {
  const r = f.resolveStaffPoolFields({ poolIds: ['ER-RN'], removedPoolIds: ['ICU-RN'], definitionsByPool: defs, existing: { badge_no: 'B-12', overtime_rate: 1.75, on_call_days: 6 } });
  assert.deepStrictEqual(r.values, { overtime_rate: 1.75, on_call_days: 6 }); // badge_no only in ICU-RN -> removed
  assert.deepStrictEqual(f.resolveStaffPoolFields({ poolIds: [], removedPoolIds: ['ICU-RN'], definitionsByPool: defs, existing: { badge_no: 'x', overtime_rate: 2 } }).values, {});
});

test('keys are not removed without an unassigned pool (e.g. a pool dropped a field from its definitions)', () => {
  const shrunk = new Map([['ICU-RN', [{ key: 'overtime_rate', type: 'float', default: 1.5 }]]]);
  const r = f.resolveStaffPoolFields({ poolIds: ['ICU-RN'], definitionsByPool: shrunk, existing: { badge_no: 'B-12', overtime_rate: 1.75, note: 'kept' } });
  assert.deepStrictEqual(r.values, { badge_no: 'B-12', note: 'kept', overtime_rate: 1.75 });
  // a removed pool whose key is still held from another pool: kept
  const r2 = f.resolveStaffPoolFields({ poolIds: ['ER-RN'], removedPoolIds: ['CLEAN'], definitionsByPool: defs, existing: { overtime_rate: 1.75, on_call_days: 6 } });
  assert.deepStrictEqual(r2.values, { overtime_rate: 1.75, on_call_days: 6 });
  // once a pool is unassigned, a leftover key no remaining pool defines goes too
  const r3 = f.resolveStaffPoolFields({ poolIds: ['ER-RN'], removedPoolIds: ['CLEAN'], definitionsByPool: defs, existing: { overtime_rate: 1.75, on_call_days: 6, note: 'old' } });
  assert.deepStrictEqual(r3.values, { overtime_rate: 1.75, on_call_days: 6 });
});

test('a kept value that does not fit the owning type is reported', () => {
  const r = f.resolveStaffPoolFields({ poolIds: ['CLEAN'], definitionsByPool: defs, existing: { overtime_rate: 1.75 } });
  assert.deepStrictEqual(r.conflicts, ['overtime_rate']);
});

test('request values are type-checked; unknown keys rejected; null clears', () => {
  const { owned, values } = f.resolveStaffPoolFields({ poolIds: ['ICU-RN', 'ER-RN'], definitionsByPool: defs, existing: {} });
  const ok = f.applyStaffFieldInput(owned, values, { badge_no: 'B-7', on_call_days: 5, overtime_rate: null });
  assert.deepStrictEqual(ok.errors, []);
  assert.deepStrictEqual(ok.values, { badge_no: 'B-7', overtime_rate: null, on_call_days: 5 });
  const bad = f.applyStaffFieldInput(owned, values, { on_call_days: 2.5, badge_no: 3, colour: 'red' });
  assert.strictEqual(bad.errors.length, 3);
  assert.match(bad.errors.join(' '), /whole number.*must be a string.*not defined/);
});

test('assignedPoolIds reads objects or strings, in order, without duplicates', () => {
  assert.deepStrictEqual(f.assignedPoolIds([{ pool_id: 'A', pool_name: 'a' }, 'B', { pool_id: 'A' }, null, {}]), ['A', 'B']);
  assert.deepStrictEqual(f.assignedPoolIds(undefined), []);
});

test('allocation keys: type number, competency 0-10, assignments >= 0, min <= max', () => {
  assert.match(f.staffFieldsSchema.safeParse([{ key: 'competency_score', type: 'float' }]).error.issues[0].message, /must have type number/);
  assert.match(f.staffFieldsSchema.safeParse([{ key: 'competency_score', type: 'number', default: 11 }]).error.issues[0].message, /between 0 and 10/);
  assert.ok(f.staffFieldsSchema.safeParse(f.allocationStaffFieldDefinitions({ competency_score: 7, min_assignment: 1, max_assignment: 4 })).success);
  const pools = new Map([['W-RN', f.allocationStaffFieldDefinitions({ competency_score: 7, min_assignment: 1, max_assignment: 4 })]]);
  const { owned, values } = f.resolveStaffPoolFields({ poolIds: ['W-RN'], definitionsByPool: pools, existing: {} });
  assert.deepStrictEqual(values, { competency_score: 7, min_assignment: 1, max_assignment: 4 });
  assert.match(f.applyStaffFieldInput(owned, values, { competency_score: 12 }).errors[0], /between 0 and 10/);
  assert.match(f.applyStaffFieldInput(owned, values, { min_assignment: -1 }).errors[0], /0 or more/);
  assert.match(f.applyStaffFieldInput(owned, values, { min_assignment: 5 }).errors[0], /cannot exceed/);
  assert.deepStrictEqual(f.applyStaffFieldInput(owned, values, { min_assignment: 5, max_assignment: 6 }).errors, []);
});
