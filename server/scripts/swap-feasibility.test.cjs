require('ts-node').register({ project: require('node:path').join(__dirname, '../tsconfig.json') });
process.env.APP_TIMEZONE = 'UTC'; // the tests compute dates in UTC
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { WebSocketServer } = require('ws');
const prisma = require('../src/models/prisma').default;
const { checkSwapFeasibility, summarizeSwapScore } = require('../src/services/swapFeasibility');

const iso = d => d.toISOString().slice(0, 10);
const today = new Date(); today.setUTCHours(0, 0, 0, 0);
const day = n => { const d = new Date(today); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const SWAP_DAY = day(2);

// Requester R (only dynamic staff in Surgery) and two colleagues; C2 is static, so a full
// roster run would skip this group, but the feasibility check must still build it.
function mockOrg(planned) {
  const member = (staff_id, contract_id) => ({ id: staff_id, staff_id, organization_id: 1, contract_id, roles: ['Nurse'], pool_assignments: [{ pool_id: 'SUR-1' }] });
  prisma.staff.findMany = async () => [member('R', 'DYN'), member('C1', 'STA'), member('C2', 'STA'), { ...member('X', 'DYN'), pool_assignments: [{ pool_id: 'ICU-1' }] }];
  prisma.staff.findFirst = async ({ where }) => (where.staff_id === 'R' ? member('R', 'DYN') : null);
  prisma.resourcePool.findMany = async () => [
    { pool_id: 'SUR-1', department_id: 1, ward_id: null, primary_role: 'Nurse', demand_hard: true, demand_configs: [{ demand_matrix: [{ shift: 'D', monday: 1 }] }] },
    { pool_id: 'ICU-1', department_id: 2, ward_id: null, primary_role: 'Nurse', demand_hard: true, demand_configs: [{ demand_matrix: [{ shift: 'D', monday: 1 }] }] },
  ];
  prisma.shift.findMany = async () => [{ name: 'Day', alias: 'D', start_time: '07:00' }, { name: 'Night', alias: 'N', start_time: '22:00' }];
  prisma.contract.findMany = async () => [{ contract_id: 'DYN', type: 'DYNAMIC', configuration: {} }, { contract_id: 'STA', type: 'STATIC', configuration: {} }];
  prisma.forbiddenPattern.findFirst = async () => null;
  prisma.leaveShiftRequest.findMany = async () => [];
  prisma.attendance.findMany = async () => [];
  prisma.rostering.findUnique = async () => ({ employee_centric: planned });
  prisma.rostering.findMany = async () => [{ employee_centric: planned }];
}

function fakeSolver(reply) {
  const wss = new WebSocketServer({ port: 0 });
  const received = [];
  wss.on('connection', ws => ws.on('message', raw => {
    received.push(JSON.parse(raw.toString()));
    if (reply) ws.send(JSON.stringify(reply));
  }));
  return new Promise(resolve => wss.on('listening', () => {
    process.env.WEBSOCKET_URL_ROSTER_SWAP = `ws://127.0.0.1:${wss.address().port}/roster/swapping_score`;
    resolve({ received, close: () => new Promise(r => wss.close(r)) });
  }));
}

const planned = {
  R: { [SWAP_DAY]: { pool: 'SUR-1', shift: 'D' } },
  C1: { [SWAP_DAY]: { pool: 'SUR-1', shift: 'N' } },
  C2: { [SWAP_DAY]: { pool: 'SUR-1', shift: 'N' } },
};

test('builds the requester group payload with swap_requests and returns the solver feasibility list', async () => {
  mockOrg(planned);
  const score = {
    C1: { C1: {}, R: { late_followed_day: [false, 14] } },
    C2: { C2: { night_followed_day: [true, 35] }, R: {} },
  };
  const solver = await fakeSolver({ status: 'completed', result: JSON.stringify(score) });
  try {
    const result = await checkSwapFeasibility(1, { staffId: 'R', date: SWAP_DAY, shift: 'N' });
    const [sent] = solver.received;
    assert.deepEqual(sent.swap_requests, ['R', SWAP_DAY, 'N']);
    assert.deepEqual(Object.keys(sent.pool_role_map), ['SUR-1']); // only R's group, not ICU
    assert.deepEqual(Object.keys(sent.employee_profiles).sort(), ['C1', 'C2', 'R']);
    assert.equal(sent.start_date, SWAP_DAY); // only the planned day is sent
    assert.equal(sent.horizon, 1);
    assert.equal(sent.assigned_schedules.R[SWAP_DAY].shift, 'D');
    assert.equal(sent.data, undefined, 'sent as the raw payload, not the {data, config} envelope');
    assert.deepEqual(result.feasibility, score);
    assert.deepEqual(result.current_assignment, { pool: 'SUR-1', shift: 'D' });
    assert.deepEqual(result.candidates.map(c => [c.staff_id, c.feasible, c.soft_penalty]), [['C1', true, 14], ['C2', false, 0]]);
  } finally { await solver.close(); }
});

test('refuses when the requester has no planned shift, is off, or already has the wanted shift', async () => {
  const solver = await fakeSolver({ status: 'completed', result: '{}' });
  try {
    mockOrg({});
    await assert.rejects(checkSwapFeasibility(1, { staffId: 'R', date: SWAP_DAY, shift: 'N' }), e => e.status === 409 && /no planned roster/.test(e.message));
    mockOrg({ ...planned, R: { [SWAP_DAY]: { pool: null, shift: 'O' } } });
    await assert.rejects(checkSwapFeasibility(1, { staffId: 'R', date: SWAP_DAY, shift: 'N' }), e => e.status === 409 && /not working/.test(e.message));
    mockOrg(planned);
    await assert.rejects(checkSwapFeasibility(1, { staffId: 'R', date: SWAP_DAY, shift: 'D' }), e => e.status === 409 && /already on shift D/.test(e.message));
    await assert.rejects(checkSwapFeasibility(1, { staffId: 'NOPE', date: SWAP_DAY, shift: 'N' }), e => e.status === 404);
    assert.equal(solver.received.length, 0, 'the solver is not called when the request cannot be checked');
  } finally { await solver.close(); }
});

test('solver errors, timeouts and a missing URL map to 502 / 504 / 503', async () => {
  mockOrg(planned);
  let solver = await fakeSolver({ status: 'error', message: 'bad payload' });
  try {
    await assert.rejects(checkSwapFeasibility(1, { staffId: 'R', date: SWAP_DAY, shift: 'N' }), e => e.status === 502 && /bad payload/.test(e.message));
  } finally { await solver.close(); }
  solver = await fakeSolver(null); // never answers
  process.env.SWAP_FEASIBILITY_TIMEOUT_MS = '200';
  try {
    await assert.rejects(checkSwapFeasibility(1, { staffId: 'R', date: SWAP_DAY, shift: 'N' }), e => e.status === 504);
  } finally { delete process.env.SWAP_FEASIBILITY_TIMEOUT_MS; await solver.close(); }
  delete process.env.WEBSOCKET_URL_ROSTER_SWAP;
  await assert.rejects(checkSwapFeasibility(1, { staffId: 'R', date: SWAP_DAY, shift: 'N' }), e => e.status === 503);
});

test('summary: feasible first, then lowest soft penalty', () => {
  const list = summarizeSwapScore({
    A: { A: { x: [true, 5] }, R: {} },
    B: { B: { y: [false, 10] }, R: {} },
    C: { C: {}, R: { z: [false, 3] } },
  }, 'R');
  assert.deepEqual(list.map(c => c.staff_id), ['C', 'B', 'A']);
  assert.deepEqual(list[2].candidate.hard_violations, [{ name: 'x', weight: 5 }]);
});

test('the window is the unbroken run of planned days around the swap date, never before today', async () => {
  const { plannedWindow } = require('../src/services/swapFeasibility');
  const roster = { A: { [day(0)]: {}, [day(1)]: {}, [day(3)]: {}, [day(4)]: {}, [day(5)]: {} }, B: { [day(-1)]: {}, [day(6)]: {} } };
  prisma.rostering.findMany = async () => [{ employee_centric: roster }];
  const iso = d => d.toISOString().slice(0, 10);
  let w = await plannedWindow(1, day(4));
  assert.deepEqual([iso(w.start), iso(w.end)], [day(3), day(6)]); // day 2 is a gap
  w = await plannedWindow(1, day(1));
  assert.deepEqual([iso(w.start), iso(w.end)], [day(0), day(1)]); // yesterday is planned but in the past
  assert.equal(await plannedWindow(1, day(2)), null);
  assert.equal(await plannedWindow(1, day(-1)), null);
});
