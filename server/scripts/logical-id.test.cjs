require('ts-node').register({ project: require('node:path').join(__dirname, '../tsconfig.json'), transpileOnly: true });
const test = require('node:test');
const assert = require('node:assert');
const {
  nameCodePrefix, staffIdPrefix, nextLogicalId, LogicalIdAllocator, createWithLogicalId,
} = require('../src/utils/logicalId');

test('prefixes come from the name', () => {
  assert.strictEqual(nameCodePrefix('Internal Medicine'), 'INT-MED');
  assert.strictEqual(nameCodePrefix('Cardiology Ward Registered Nurses'), 'CAR-WAR');
  assert.strictEqual(nameCodePrefix('Surgery'), 'SUR');
  assert.strictEqual(nameCodePrefix('  Post-Op   Recovery Ward '), 'POS-REC');
  assert.strictEqual(nameCodePrefix('A&E Unit'), 'AE-UNI');
  assert.strictEqual(nameCodePrefix('!!!'), 'X');
  assert.strictEqual(staffIdPrefix('Priya Nair'), 'STAFF-PN');
  assert.strictEqual(staffIdPrefix('Nurse Priya Nair'), 'STAFF-NP');
  assert.strictEqual(staffIdPrefix('Madonna'), 'STAFF-MA');
});

test('next free number per prefix', () => {
  assert.strictEqual(nextLogicalId('STAFF-PN', []), 'STAFF-PN-0001');
  assert.strictEqual(nextLogicalId('STAFF-PN', ['STAFF-PN-0001', 'STAFF-PN-0003', 'STAFF-AB-0009']), 'STAFF-PN-0004');
  // A longer prefix sharing the start is a different prefix.
  assert.strictEqual(nextLogicalId('CAR', ['CAR-WAR-0005', 'CAR-0002']), 'CAR-0003');
  assert.strictEqual(nextLogicalId('CAR-WAR', ['CAR-0002', 'CAR-WAR-0005']), 'CAR-WAR-0006');
  // Legacy ids that don't follow the pattern are ignored.
  assert.strictEqual(nextLogicalId('STAFF-RM', ['RMC-0001', 'STAFF-RM-x']), 'STAFF-RM-0001');
  assert.strictEqual(nextLogicalId('BIG', ['BIG-9999']), 'BIG-10000');
});

test('allocator never hands out the same id twice', () => {
  const a = new LogicalIdAllocator(['CAR-WAR-0001']);
  assert.deepStrictEqual([a.next('CAR-WAR'), a.next('CAR-WAR'), a.next('RES-WAR')], ['CAR-WAR-0002', 'CAR-WAR-0003', 'RES-WAR-0001']);
});

test('create retries with a new number after a unique clash on the id', async () => {
  const taken = ['STAFF-PN-0001'];
  let calls = 0;
  const row = await createWithLogicalId('STAFF-PN', 'staff_id', async () => taken, async id => {
    calls++;
    if (calls === 1) { taken.push(id); throw Object.assign(new Error('dup'), { code: 'P2002', meta: { target: ['staff_id'] } }); }
    return { staff_id: id };
  });
  assert.deepStrictEqual(row, { staff_id: 'STAFF-PN-0003' });
  assert.strictEqual(calls, 2);
  // Other errors (e.g. a duplicate name) are not retried.
  await assert.rejects(
    createWithLogicalId('SUR', 'code', async () => [], async () => { throw Object.assign(new Error('dup name'), { code: 'P2002', meta: { target: ['organization_id', 'name'] } }); }),
    /dup name/,
  );
});
