require('ts-node').register({ project: require('node:path').join(__dirname, '../tsconfig.json') });
process.env.APP_TIMEZONE = 'UTC';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const prisma = require('../src/models/prisma').default;
const manager = require('../src/services/schedulingProcessManager');
const trigger = require('../src/services/schedulingAutoTrigger');

const calls = [];
let nextResult = { success: true, message: 'Process started successfully' };
manager.getProcessState = () => ({ running: false });
manager.triggerProcess = async (org, options) => { calls.push({ org, poolIds: options.poolIds, hasDate: options.triggerDate instanceof Date }); return nextResult; };
const drain = () => trigger.startIfDue();

test('a change with no pools starts nothing; pools are collected per organization', async () => {
  trigger.markSchedulingDirty(1, []);
  trigger.markSchedulingDirty(1, [null, undefined, '']);
  assert.deepEqual(trigger.getDirtyPools(), {});
  await drain();
  assert.equal(calls.length, 0);
  trigger.markSchedulingDirty(1, ['ICU-0007']);
  trigger.markSchedulingDirty(1, ['ICU-0007', 'CRI-RES-0002']);
  trigger.markSchedulingDirty(2, ['OTHER-ORG']);
  assert.deepEqual(trigger.getDirtyPools(), { 1: ['CRI-RES-0002', 'ICU-0007'], 2: ['OTHER-ORG'] });
});

test('a run is scoped to the dirty pools only, and takes them so new changes wait for the next run', async () => {
  await drain();
  assert.deepEqual(calls.at(-1), { org: 1, poolIds: ['CRI-RES-0002', 'ICU-0007'], hasDate: true });
  assert.deepEqual(trigger.getDirtyPools(), { 2: ['OTHER-ORG'] });
  trigger.markSchedulingDirty(1, ['SUR-0011']); // arrives during the run
  trigger.onSchedulingComplete(1, true);        // success → follow-up starts the next due org
  await new Promise(r => setImmediate(r));
  assert.deepEqual(calls.map(c => c.poolIds), [['CRI-RES-0002', 'ICU-0007'], ['OTHER-ORG']]);
  assert.deepEqual(trigger.getDirtyPools(), { 1: ['SUR-0011'] });
  trigger.onSchedulingComplete(2, true);
  await new Promise(r => setImmediate(r));
  assert.deepEqual(calls.at(-1).poolIds, ['SUR-0011']);
  trigger.onSchedulingComplete(1, true);
  await new Promise(r => setImmediate(r));
  assert.deepEqual(trigger.getDirtyPools(), {});
});

test('a failed run puts its pools back; "nothing to roster" does not retry forever', async () => {
  calls.length = 0;
  trigger.markSchedulingDirty(1, ['ICU-0007']);
  await drain();
  nextResult = { success: true, message: 'ok' };
  trigger.onSchedulingComplete(1, false); // run failed
  await new Promise(r => setImmediate(r)); // follow-up retries it straight away
  assert.deepEqual(calls.map(c => c.poolIds), [['ICU-0007'], ['ICU-0007']]);
  trigger.onSchedulingComplete(1, true);
  await new Promise(r => setImmediate(r));

  nextResult = { success: false, message: 'Process is still running' };
  trigger.markSchedulingDirty(1, ['P-BUSY']);
  await drain();
  assert.deepEqual(trigger.getDirtyPools(), { 1: ['P-BUSY'] }, 'kept for retry');
  nextResult = { success: false, message: 'Failed to start process' };
  await drain();
  assert.deepEqual(trigger.getDirtyPools(), {}, 'e.g. no eligible group: dropped, not retried every tick');
  nextResult = { success: true, message: 'ok' };
});

test('contract changes mark the pools of the staff on that contract; staff pool ids are read safely', async () => {
  prisma.staff.findMany = async ({ where }) => {
    assert.deepEqual(where, { organization_id: 1, contract_id: { in: ['DYN-0001'] } });
    return [{ pool_assignments: [{ pool_id: 'A' }, { pool_id: 'B' }] }, { pool_assignments: null }, { pool_assignments: [{ pool_name: 'x' }] }];
  };
  await trigger.markContractStaffDirty(1, ['DYN-0001']);
  assert.deepEqual(trigger.getDirtyPools(), { 1: ['A', 'B'] });
  assert.deepEqual(trigger.staffPoolIds({ pool_assignments: 'oops' }), []);
  assert.deepEqual(trigger.staffPoolIds(null), []);
});
