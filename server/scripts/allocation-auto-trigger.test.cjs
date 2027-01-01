require('ts-node').register({ project: require('node:path').join(__dirname, '../tsconfig.json'), transpileOnly: true });
const test = require('node:test');
const assert = require('node:assert');
const prisma = require('../src/models/prisma').default;
const alloc = require('../src/services/patientAllocation');
const trigger = require('../src/services/allocationAutoTrigger');

function mockDb() {
  prisma.department.findMany = async () => [{ id: 2, name: 'Critical Care' }, { id: 3, name: 'Surgery' }];
  prisma.ward.findMany = async () => [{ id: 10, name: 'ICU Ward A' }];
  prisma.resourcePool.findMany = async () => [
    { pool_id: 'ICU-0007', department_id: 2, ward_id: 10, pool_assignments: [] },
    { pool_id: 'CRI-0002', department_id: 2, ward_id: null, pool_assignments: [] },
  ];
  prisma.renewableResourcePool.findMany = async () => [
    { id: 1, pool_id: 'ICU-BED', department: 'Critical Care', ward_id: 10 },
    { id: 2, pool_id: 'STEP-BED', department: 'critical care', ward_id: null },
  ];
}

test('marksForEvents: every event marks its pool; a ward/department change also marks the old group', () => {
  const marks = trigger.marksForEvents([
    { pool_id: 'ICU-BED', event_type: 'UNIT_UPDATED', changes: { 'fields.acuity_score': { from: 3, to: 7 } } },
    { pool_id: 'STEP-BED', event_type: 'POOL_UPDATED', changes: { ward_id: { from: 10, to: null } } },
  ]);
  assert.deepStrictEqual(marks, [{ poolId: 'ICU-BED' }, { poolId: 'STEP-BED' }, { movedPool: 'STEP-BED', wardId: 10 }]);
});

test('resolveGroups: a pool maps to its department + ward group; a moved pool also to the group it left', async () => {
  mockDb();
  assert.deepStrictEqual(await trigger.resolveGroups(1, [{ poolId: 'ICU-BED' }]), ['department:2|ward:10']);
  // STEP-BED is now in Critical Care / no ward, but it moved out of ward 10.
  const keys = await trigger.resolveGroups(1, [{ poolId: 'STEP-BED' }, { movedPool: 'STEP-BED', wardId: 10 }]);
  assert.deepStrictEqual(keys.sort(), ['department:2|ward:10', 'department:2|ward:none']);
  // An old group that no longer exists is ignored.
  assert.deepStrictEqual(await trigger.resolveGroups(1, [{ movedPool: 'STEP-BED', department: 'Surgery' }]), []);
});

test('tick: waits for changes to settle, runs only the changed groups, retries after a failure', async () => {
  mockDb();
  process.env.WEBSOCKET_URL_MATCHING = 'ws://example.invalid/matching/';
  trigger._pendingForTests.clear();
  const calls = [];
  let fail = false;
  const original = alloc.runAllocation;
  alloc.runAllocation = async (org, input) => { calls.push([org, input.groupKeys]); if (fail) throw new Error('boom'); return { results: [], skipped: [], failed: [] }; };
  try {
    trigger.markAllocationDirty(1, [{ poolId: 'ICU-BED' }], 1000);
    await trigger.allocationTick(2000); // only 1 s after the change: not settled yet
    assert.strictEqual(calls.length, 0);
    await trigger.allocationTick(5000);
    assert.deepStrictEqual(calls, [[1, ['department:2|ward:10']]]);
    assert.strictEqual(trigger._pendingForTests.size, 0);

    fail = true;
    trigger.markAllocationDirty(1, [{ poolId: 'STEP-BED' }], 6000);
    await trigger.allocationTick(10000);
    assert.strictEqual(calls.length, 2);
    assert.ok(trigger._pendingForTests.has(1), 'marks are put back after a failed run');
  } finally {
    alloc.runAllocation = original;
    trigger._pendingForTests.clear();
    delete process.env.WEBSOCKET_URL_MATCHING;
  }
});

test('tick: without WEBSOCKET_URL_MATCHING nothing runs and marks are dropped', async () => {
  delete process.env.WEBSOCKET_URL_MATCHING;
  trigger.markAllocationDirty(1, [{ poolId: 'ICU-BED' }], 0);
  await trigger.allocationTick(100000);
  assert.strictEqual(trigger._pendingForTests.size, 0);
});
