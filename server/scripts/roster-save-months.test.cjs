require('ts-node').register({ project: require('node:path').join(__dirname, '../tsconfig.json') });
process.env.APP_TIMEZONE = 'UTC';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { WebSocketServer } = require('ws');
const prisma = require('../src/models/prisma').default;
const preparer = require('../src/services/schedulingPayloadPreparer');
const manager = require('../src/services/schedulingProcessManager');
const { splitRosteringViewsByMonth } = require('../src/services/rosteringMerge');

// A solver result spanning 30 Dec 2026 → 2 Jan 2027 (what a dirty run produces).
const result = {
  employee_centric: {
    A: { '2026-12-30': { pool: 'ICU', shift: 'D' }, '2027-01-02': { pool: 'ICU', shift: 'N' } },
    B: { '2026-12-31': { pool: 'ICU', shift: 'E' } },
  },
  pool_centric: { ICU: { '2026-12-30': { D: ['A'] }, '2026-12-31': { E: ['B'] }, '2027-01-02': { N: ['A'] } } },
  date_centric: { '2026-12-30': { ICU: { D: ['A'] } }, '2026-12-31': { ICU: { E: ['B'] } }, '2027-01-02': { ICU: { N: ['A'] } } },
};

test('splitRosteringViewsByMonth puts every day in its own month', () => {
  const months = splitRosteringViewsByMonth(result, '2026-12');
  assert.deepEqual([...months.keys()].sort(), ['2026-12', '2027-01']);
  assert.deepEqual(months.get('2026-12').employee_centric, {
    A: { '2026-12-30': { pool: 'ICU', shift: 'D' } }, B: { '2026-12-31': { pool: 'ICU', shift: 'E' } },
  });
  assert.deepEqual(months.get('2027-01').employee_centric, { A: { '2027-01-02': { pool: 'ICU', shift: 'N' } } });
  assert.deepEqual(months.get('2027-01').pool_centric, { ICU: { '2027-01-02': { N: ['A'] } } });
  assert.deepEqual(Object.keys(months.get('2026-12').date_centric), ['2026-12-30', '2026-12-31']);
});

async function runWithFakeSolver({ scoped, rows, received = [] }) {
  const wss = new WebSocketServer({ port: 0 });
  await new Promise(r => wss.on('listening', r));
  // Behaves like hospital_optimizations' WS /roster/: one payload in, result as a JSON string, then close.
  wss.on('connection', ws => ws.on('message', raw => {
    received.push(JSON.parse(raw.toString()));
    ws.send(JSON.stringify({ status: 'completed', result: JSON.stringify({ status: 'OPTIMAL', roaster: result }) }));
    ws.close();
  }));
  process.env.WEBSOCKET_URL_ROSTER = `ws://127.0.0.1:${wss.address().port}/`;
  preparer.prepareSchedulePayload = async () => [
    { start_date: '2026-12-30', horizon: 4, pool_role_map: { ICU: 'Nurse' }, swap_requests: [] },
    { start_date: '2026-12-30', horizon: 4, pool_role_map: { ICU: 'Nurse' }, swap_requests: [] },
  ];
  const writes = [];
  const tx = { rostering: {
    findUnique: async ({ where }) => rows[`${where.organization_id_year_month.year}-${where.organization_id_year_month.month}`] ?? null,
    upsert: async args => { writes.push(args); },
  } };
  prisma.$transaction = async fn => fn(tx);
  const done = new Promise(r => manager.registerSchedulingCompletionHook((org, ok) => r(ok)));
  const started = await manager.triggerProcess(1, scoped ? { triggerDate: new Date(), poolIds: ['ICU'] } : {});
  assert.equal(started.success, true);
  assert.equal(await done, true);
  wss.close();
  return writes;
}

test('a run spanning two months saves December and January to their own rows', async () => {
  const writes = await runWithFakeSolver({ scoped: false, rows: {} });
  assert.deepEqual(writes.map(w => [w.where.organization_id_year_month.year, w.where.organization_id_year_month.month]), [[2026, 12], [2027, 1]]);
  assert.deepEqual(Object.keys(writes[0].create.employee_centric.A), ['2026-12-30']);
  assert.deepEqual(Object.keys(writes[1].create.employee_centric.A), ['2027-01-02']);
  assert.equal(writes[1].create.employee_centric.B, undefined);
});

test('a pool-scoped run merges each month into its existing row and keeps other pools', async () => {
  const rows = {
    '2026-12': { employee_centric: { Z: { '2026-12-30': { pool: 'SUR', shift: 'D' } } }, pool_centric: { SUR: { '2026-12-30': { D: ['Z'] } } }, date_centric: { '2026-12-30': { SUR: { D: ['Z'] } } } },
  };
  const writes = await runWithFakeSolver({ scoped: true, rows });
  const dec = writes.find(w => w.where.organization_id_year_month.month === 12).update;
  assert.deepEqual(Object.keys(dec.employee_centric).sort(), ['A', 'B', 'Z']);
  assert.deepEqual(dec.date_centric['2026-12-30'], { SUR: { D: ['Z'] }, ICU: { D: ['A'] } });
  assert.ok(dec.pool_centric.SUR);
  const jan = writes.find(w => w.where.organization_id_year_month.month === 1);
  assert.deepEqual(Object.keys(jan.create.employee_centric), ['A']); // no January row yet → created
});

test('payloads go to the solver raw (no {data, config} envelope), one per connection', async () => {
  const received = [];
  await runWithFakeSolver({ scoped: false, rows: {}, received });
  assert.equal(received.length, 2);
  for (const message of received) {
    assert.equal(message.data, undefined);
    assert.equal(message.config, undefined);
    assert.equal(message.start_date, '2026-12-30');
    assert.deepEqual(message.swap_requests, []);
  }
});

test('extractRosterSolution reads the new result string and the old solutions shape', () => {
  const { extractRosterSolution } = manager;
  assert.deepEqual(extractRosterSolution({ status: 'completed', result: JSON.stringify({ status: 'OPTIMAL', roaster: { employee_centric: { A: {} } } }) }), { employee_centric: { A: {} } });
  assert.deepEqual(extractRosterSolution({ status: 'completed', result: { roaster: { pool_centric: {} } } }), { pool_centric: {} });
  assert.deepEqual(extractRosterSolution({ status: 'completed', solutions: { date_centric: {} } }), { date_centric: {} });
  assert.deepEqual(extractRosterSolution({ status: 'completed', result: 'not json' }), {});
});
