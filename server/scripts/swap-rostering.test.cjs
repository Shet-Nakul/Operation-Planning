require('ts-node').register({ project: require('node:path').join(__dirname, '../tsconfig.json') });
process.env.APP_TIMEZONE = 'UTC'; // the tests compute dates in UTC
const { test } = require('node:test');
const assert = require('node:assert/strict');
const prisma = require('../src/models/prisma').default;
const payloads = require('../src/services/schedulingPayloadPreparer');
const manager = require('../src/services/schedulingProcessManager');
const { mergeRosteringViews } = require('../src/services/rosteringMerge');
prisma.attendance.findMany = async () => []; // no attendance history unless a test sets it

test('later solver runs keep approved swaps: both shifts fixed as preferences, old assignments unpinned', async () => {
  prisma.staff.findMany = async () => [
    { id: 1, staff_id: 'EMP-1', contract_id: 'DYNAMIC', roles: ['Nurse'], pool_assignments: [{ pool_id: 'POOL-1' }] },
    { id: 2, staff_id: 'EMP-2', contract_id: 'DYNAMIC', roles: ['Nurse'], pool_assignments: [{ pool_id: 'POOL-1' }, { pool_id: 'POOL-2' }] },
    { staff_id: 'EMP-3', contract_id: 'DYNAMIC', roles: ['Nurse'], pool_assignments: [{ pool_id: 'POOL-3' }] },
    { staff_id: 'EMP-4', contract_id: 'DYNAMIC', roles: ['Nurse'], pool_assignments: [{ pool_id: 'POOL-3' }] },
  ];
  prisma.resourcePool.findMany = async () => [1, 2, 3].map(id => ({
    pool_id: `POOL-${id}`, primary_role: 'Nurse', demand_configs: [{ demand_matrix: [{ shift: 'E', monday: 1 }] }],
  }));
  prisma.shift.findMany = async () => [{ name: 'Early', alias: 'E' }, { name: 'Night', alias: 'N' }];
  prisma.contract.findMany = async () => [{ contract_id: 'DYNAMIC', type: 'DYNAMIC', constraints: [] }];
  prisma.forbiddenPattern.findFirst = async () => null;
  prisma.rostering.findUnique = async () => ({ employee_centric: {
    'EMP-1': { '2099-11-12': { shift: 'E', pool: 'POOL-1' }, '2099-11-15': { shift: 'E', pool: 'POOL-1' } },
    'EMP-2': { '2099-11-12': { shift: 'N', pool: 'POOL-1' } },
  } });
  let approved = false;
  prisma.leaveShiftRequest.findMany = async () => approved ? [{
    id: 1, staff: { staff_id: 'EMP-1' }, shift_preference: 'E',
    metadata: { swap: true, preferred_shift: 'N', target_staff_id: 2, target_staff_code: 'EMP-2' },
    start_date: '2099-11-12', end_date: '2099-11-12', created_at: new Date('2099-10-29'),
  }] : [];
  const options = { triggerDate: new Date('2099-11-01'), poolIds: ['POOL-1'], endDate: new Date('2100-01-12') };
  const pending = await payloads.prepareSchedulePayload(5, options);
  assert.deepEqual(pending[0].preferred_schedules, {});
  approved = true;
  const payload = await payloads.prepareSchedulePayload(5, options);
  assert.equal(payload.length, 1);
  assert.deepEqual(Object.keys(payload[0].pool_role_map), ['POOL-1', 'POOL-2']);
  assert.equal(payload[0].preferred_schedules['EMP-1']['2099-11-12'].shift, 'N');
  assert.equal(payload[0].preferred_schedules['EMP-2']['2099-11-12'].shift, 'E');
  assert.equal(payload[0].assigned_schedules['EMP-1']['2099-11-12'], undefined);
  assert.equal(payload[0].assigned_schedules['EMP-2']['2099-11-12'], undefined);
  assert.equal(payload[0].assigned_schedules['EMP-1']['2099-11-15'].shift, 'E');
  assert.equal(payload[0].start_date, '2099-11-01');
  assert.equal(payload[0].horizon, 73);
});

test('pool-scoped persistence preserves other pools, employees, and dates', () => {
  const existing = {
    employee_centric: { A: { '2026-11-01': { shift: 'D' }, '2026-11-12': { shift: 'D' } }, B: { '2026-11-12': { shift: 'N' } } },
    pool_centric: { P1: { '2026-11-12': { D: ['A'] } }, P2: { '2026-11-12': { N: ['B'] } } },
    date_centric: { '2026-11-12': { P1: { D: ['A'] }, P2: { N: ['B'] } }, '2026-11-01': { P1: { D: ['A'] } } },
  };
  const result = mergeRosteringViews(existing, {
    employee_centric: { A: { '2026-11-12': { shift: 'N' } } },
    pool_centric: { P1: { '2026-11-12': { N: ['A'] } } },
    date_centric: { '2026-11-12': { P1: { N: ['A'] } } },
  }, ['P1']);
  assert.equal(result.employee_centric.A['2026-11-12'].shift, 'N');
  assert.deepEqual(result.employee_centric.B, existing.employee_centric.B);
  assert.deepEqual(result.employee_centric.A['2026-11-01'], existing.employee_centric.A['2026-11-01']);
  assert.deepEqual(result.pool_centric.P2, existing.pool_centric.P2);
  assert.deepEqual(result.date_centric['2026-11-12'].P2, existing.date_centric['2026-11-12'].P2);
  assert.deepEqual(result.pool_centric.P1['2026-11-12'], { N: ['A'] });
  const offDay = mergeRosteringViews(existing, {
    employee_centric: { A: { '2026-11-12': { shift: 'O' } } },
    pool_centric: {}, date_centric: {},
  }, ['P1']);
  assert.equal(offDay.pool_centric.P1['2026-11-12'], undefined);
  assert.equal(offDay.date_centric['2026-11-12'].P1, undefined);
  assert.deepEqual(offDay.date_centric['2026-11-12'].P2, existing.date_centric['2026-11-12'].P2);
  assert.deepEqual(existing.pool_centric.P1['2026-11-12'], { D: ['A'] });
});

test('a scoped solver run persists merged results and rejects a concurrent start during payload preparation', async () => {
  const { WebSocketServer } = require('ws');
  const ws = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise(resolve => ws.once('listening', resolve));
  const originalPrepare = payloads.prepareSchedulePayload;
  const originalUrl = process.env.WEBSOCKET_URL_ROSTER;
  let releasePayload;
  let saved;
  let complete;
  const completion = new Promise(resolve => { complete = resolve; });
  const existing = {
    employee_centric: { OTHER: { '2026-11-12': { shift: 'N', pool: 'OTHER-POOL' } } },
    pool_centric: { 'OTHER-POOL': { '2026-11-12': { N: ['OTHER'] } } },
    date_centric: { '2026-11-12': { 'OTHER-POOL': { N: ['OTHER'] } } },
  };
  payloads.prepareSchedulePayload = async () => {
    await new Promise(resolve => { releasePayload = resolve; });
    return [{ start_date: '2026-11-01', employee_profiles: { A: {} }, pool_role_map: { P1: 'Nurse' } }];
  };
  prisma.$transaction = async callback => callback({
    rostering: {
      findUnique: async () => existing,
      upsert: async args => { saved = args; },
    },
  });
  manager.registerSchedulingCompletionHook((org, success) => complete({ org, success }));
  process.env.WEBSOCKET_URL_ROSTER = `ws://127.0.0.1:${ws.address().port}`;
  ws.on('connection', socket => socket.on('message', () => socket.send(JSON.stringify({
    status: 'completed',
    solutions: {
      employee_centric: { A: { '2026-11-12': { shift: 'E', pool: 'P1' } } },
      pool_centric: { P1: { '2026-11-12': { E: ['A'] } } },
      date_centric: { '2026-11-12': { P1: { E: ['A'] } } },
    },
  }))));
  try {
    const first = manager.triggerProcess(5, { poolIds: ['P1'] });
    assert.equal(manager.getProcessState().running, true);
    assert.equal((await manager.triggerProcess(5)).success, false);
    releasePayload();
    assert.equal((await first).success, true);
    assert.deepEqual(await completion, { org: 5, success: true });
    assert.deepEqual(saved.update.employee_centric.OTHER, existing.employee_centric.OTHER);
    assert.deepEqual(saved.update.pool_centric['OTHER-POOL'], existing.pool_centric['OTHER-POOL']);
    assert.equal(saved.update.employee_centric.A['2026-11-12'].shift, 'E');
    assert.equal(manager.getProcessState().running, false);
  } finally {
    payloads.prepareSchedulePayload = originalPrepare;
    if (originalUrl === undefined) delete process.env.WEBSOCKET_URL_ROSTER;
    else process.env.WEBSOCKET_URL_ROSTER = originalUrl;
    for (const socket of ws.clients) socket.terminate();
    await new Promise(resolve => ws.close(resolve));
  }
});

const { swapInRosterViews, datesByMonth } = require('../src/services/rosterSwap');

test('swapInRosterViews: same pool swap, role-based (pool null) entries, and inputs left untouched', () => {
  const views = {
    employee_centric: { A: { d1: { pool: 'P', shift: 'D' } }, B: { d1: { pool: 'P', shift: 'N' } }, C: { d1: { pool: null, shift: 'D' } } },
    pool_centric: { P: { d1: { D: ['A'], N: ['B'] } } },
    date_centric: { d1: { P: { D: ['A'], N: ['B'] } } },
  };
  const copy = JSON.stringify(views);
  const same = swapInRosterViews(views, { requester: 'A', colleague: 'B', requesterShift: 'D', colleagueShift: 'N', dates: ['d1'] });
  assert.equal(same.ok, true);
  assert.deepEqual(same.views.pool_centric.P.d1, { D: ['B'], N: ['A'] });
  assert.deepEqual(same.views.date_centric.d1.P, { D: ['B'], N: ['A'] });
  assert.equal(JSON.stringify(views), copy);
  // a staff member without a pool only changes in employee_centric
  const rolesOnly = swapInRosterViews(views, { requester: 'C', colleague: 'B', requesterShift: 'D', colleagueShift: 'N', dates: ['d1'] });
  assert.deepEqual(rolesOnly.views.employee_centric.C.d1, { pool: 'P', shift: 'N' });
  assert.deepEqual(rolesOnly.views.employee_centric.B.d1, { pool: null, shift: 'D' });
  assert.deepEqual(rolesOnly.views.pool_centric.P.d1, { D: ['A'], N: ['C'] });
  // missing entry -> mismatch, nothing changed
  const missing = swapInRosterViews(views, { requester: 'A', colleague: 'Z', requesterShift: 'D', colleagueShift: 'N', dates: ['d1'] });
  assert.deepEqual(missing, { ok: false, mismatches: [{ date: 'd1', requester: { pool: 'P', shift: 'D' }, colleague: null }] });
});

test('datesByMonth splits a swap across roster months', () => {
  assert.deepEqual(datesByMonth(['2026-12-31', '2027-01-01']), [{ year: 2026, month: 12, dates: ['2026-12-31'] }, { year: 2027, month: 1, dates: ['2027-01-01'] }]);
});

test('pools are grouped by department + ward, then merged where they share staff', async () => {
  const dyn = (id, pools) => ({ staff_id: id, contract_id: 'DYNAMIC', roles: ['Nurse'], pool_assignments: pools.map(pool_id => ({ pool_id })) });
  prisma.staff.findMany = async () => [
    dyn('A1', ['SUR-1']), dyn('A2', ['SUR-2']),           // Surgery, no ward: SUR-1 + SUR-2 share no one
    dyn('B1', ['ICU-W1']), dyn('B2', ['ICU-W1']),          // Critical Care, ward 1
    dyn('C1', ['ICU-W2']), dyn('C2', ['ICU-W2', 'NUR-1']), // Critical Care, ward 2; C2 also in Nursing
    dyn('D1', ['NUR-1']),
    dyn('E1', ['LOOSE-1']), dyn('E2', ['LOOSE-1', 'LOOSE-2']), dyn('E3', ['LOOSE-2']), // no dept/ward, shared staff
    dyn('F1', ['LOOSE-3']), dyn('F2', ['LOOSE-3']),        // no dept/ward, alone
  ];
  const pool = (pool_id, department_id, ward_id) => ({ pool_id, department_id, ward_id, primary_role: 'Nurse', demand_configs: [{ demand_matrix: [{ shift: 'E', monday: 1 }] }] });
  prisma.resourcePool.findMany = async () => [
    { ...pool('SUR-1', 1, null), demand_hard: false }, pool('SUR-2', 1, null), pool('SUR-EMPTY', 1, null),
    pool('ICU-W1', 2, 1), pool('ICU-W2', 2, 2), pool('NUR-1', 3, null),
    pool('LOOSE-1', null, null), pool('LOOSE-2', null, null), pool('LOOSE-3', null, null),
  ];
  prisma.shift.findMany = async () => [{ name: 'Early', alias: 'E' }];
  prisma.contract.findMany = async () => [{ contract_id: 'DYNAMIC', type: 'DYNAMIC', configuration: {} }];
  prisma.forbiddenPattern.findFirst = async () => null;
  prisma.rostering.findUnique = async () => null;
  prisma.leaveShiftRequest.findMany = async () => [];
  const result = await payloads.prepareSchedulePayload(5);
  const groups = result.map(p => Object.keys(p.pool_role_map).sort().join('+')).sort();
  assert.deepEqual(groups, ['ICU-W1', 'ICU-W2+NUR-1', 'LOOSE-1+LOOSE-2', 'LOOSE-3', 'SUR-1+SUR-2']);
  // pool_demand_hard covers exactly the group's pools; false is kept, missing defaults to true
  const surgery = result.find(p => p.pool_role_map['SUR-1']);
  assert.deepEqual(surgery.pool_demand_hard, { 'SUR-1': false, 'SUR-2': true });
  for (const p of result) assert.deepEqual(Object.keys(p.pool_demand_hard).sort(), Object.keys(p.pool_role_map).sort());
});

test('assigned_schedules = planned roster from start_date to the end of the horizon, across months, never before today', async () => {
  const dyn = id => ({ staff_id: id, contract_id: 'DYNAMIC', roles: ['Nurse'], pool_assignments: [{ pool_id: 'P1' }] });
  prisma.staff.findMany = async () => [dyn('A'), dyn('B')];
  prisma.resourcePool.findMany = async () => [{ pool_id: 'P1', department_id: 1, ward_id: null, primary_role: 'Nurse', demand_configs: [{ demand_matrix: [{ shift: 'E', monday: 1 }] }] }];
  prisma.shift.findMany = async () => [{ name: 'Early', alias: 'E' }];
  prisma.contract.findMany = async () => [{ contract_id: 'DYNAMIC', type: 'DYNAMIC', configuration: {} }];
  prisma.forbiddenPattern.findFirst = async () => null;
  prisma.leaveShiftRequest.findMany = async () => [];
  const iso = d => d.toISOString().slice(0, 10);
  const today = new Date(); today.setUTCHours(0, 0, 0, 0);
  const day = n => { const d = new Date(today); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
  const ym = date => date.slice(0, 7);
  const nextMonthFirst = iso(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 1)));
  const nextMonthLast = iso(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 2, 0)));
  const afterHorizon = iso(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 2, 1)));
  const planned = {
    [ym(day(0))]: { A: { [day(-1)]: { pool: 'P1', shift: 'E' }, [day(0)]: { pool: 'P1', shift: 'E' } } },
    [ym(nextMonthFirst)]: { A: { [nextMonthFirst]: { pool: 'P1', shift: 'N' }, [nextMonthLast]: { pool: null, shift: 'O' } }, B: { [nextMonthFirst]: { pool: 'P1', shift: 'E' } } },
    [ym(afterHorizon)]: { A: { [afterHorizon]: { pool: 'P1', shift: 'E' } } },
  };
  const asked = [];
  prisma.rostering.findUnique = async ({ where }) => {
    const k = `${where.organization_id_year_month.year}-${String(where.organization_id_year_month.month).padStart(2, '0')}`;
    asked.push(k);
    return planned[k] ? { employee_centric: planned[k] } : null;
  };
  const [payload] = await payloads.prepareSchedulePayload(5, { triggerDate: new Date() });
  assert.equal(payload.start_date, day(0));
  assert.ok(asked.includes(ym(day(0))) && asked.includes(ym(nextMonthFirst)), 'reads both months of the horizon');
  const expectedA = { [day(0)]: { pool: 'P1', shift: 'E' }, [nextMonthFirst]: { pool: 'P1', shift: 'N' }, [nextMonthLast]: { pool: null, shift: 'O' } };
  if (day(-1) >= day(0)) delete expectedA[day(-1)];
  assert.deepEqual(payload.assigned_schedules.A, expectedA); // yesterday and after the horizon are left out
  assert.deepEqual(payload.assigned_schedules.B, { [nextMonthFirst]: { pool: 'P1', shift: 'E' } });
});

test('previous_schedules = attendance history: 3 × horizon days before start_date, never after today', async () => {
  const iso = d => d.toISOString().slice(0, 10);
  const today = new Date(); today.setUTCHours(0, 0, 0, 0);
  const day = n => { const d = new Date(today); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
  const dyn = id => ({ staff_id: id, contract_id: 'DYNAMIC', roles: ['Nurse'], pool_assignments: [{ pool_id: 'P1' }, { pool_id: 'P2' }] });
  prisma.staff.findMany = async () => [dyn('A'), dyn('B')];
  prisma.resourcePool.findMany = async () => ['P1', 'P2'].map(pool_id => ({ pool_id, department_id: 1, ward_id: null, primary_role: 'Nurse', demand_configs: [{ demand_matrix: [{ shift: 'E', monday: 1 }] }] }));
  prisma.shift.findMany = async () => [{ name: 'Early', alias: 'E' }, { name: 'Night', alias: 'N' }];
  prisma.contract.findMany = async () => [{ contract_id: 'DYNAMIC', type: 'DYNAMIC', configuration: {} }];
  prisma.forbiddenPattern.findFirst = async () => null;
  // the stored roster says A worked in P2 three days ago
  prisma.rostering.findUnique = async () => ({ employee_centric: { A: { [day(-3)]: { pool: 'P2', shift: 'E' } } } });
  prisma.leaveShiftRequest.findMany = async () => [{
    id: 'x', request_type: 'LEAVE', staff: { staff_id: 'B' }, shift_preference: null, metadata: {},
    start_date: day(-3), end_date: day(-3), created_at: new Date(),
  }];
  const early = { alias: 'E', start_time: '06:00' }, night = { alias: 'N', start_time: '22:00' };
  const row = (staff_id, date, status, shift) => ({ date, status, shift, staff: { staff_id, pool_assignments: [{ pool_id: 'P1' }, { pool_id: 'P2' }] } });
  let asked;
  prisma.attendance.findMany = async args => { asked = args.where.date; return [
    row('A', day(-3), 'PRESENT', early),                                      // roster pool P2
    row('A', day(-1), 'PRESENT', early), row('A', day(-1), 'PRESENT', night), // double shift → N, first pool P1
    row('B', day(-3), 'ABSENT', early),                                       // approved leave → V
    row('B', day(-2), 'ABSENT', early),                                       // absent, no leave → O
    row('B', day(-1), 'ABSENT', early), row('B', day(-1), 'PRESENT', night),  // PRESENT wins
  ]; };
  const [payload] = await payloads.prepareSchedulePayload(5, { triggerDate: new Date() });
  assert.equal(payload.start_date, day(0));
  // look-back = 3 × horizon days before start_date, ending the day before start_date (yesterday)
  assert.deepEqual(asked, { gte: day(-3 * payload.horizon), lte: day(-1) });
  assert.deepEqual(payload.previous_schedules, {
    A: { [day(-3)]: { pool: 'P2', shift: 'E' }, [day(-1)]: { pool: 'P1', shift: 'N' } },
    B: { [day(-3)]: { pool: 'DayOff', shift: 'V' }, [day(-2)]: { pool: 'DayOff', shift: 'O' }, [day(-1)]: { pool: 'P1', shift: 'N' } },
  });

  // cron/manual run (start = 1st of next month): history still stops at today, not the day before start
  await payloads.prepareSchedulePayload(5);
  assert.equal(asked.lte, day(0));
  prisma.attendance.findMany = async () => [];
});

test("pools whose primary_role the staff member lacks are dropped; staff with no pool left are left out", async () => {
  const member = (staff_id, roles, pools, contract_id = 'DYNAMIC') => ({ staff_id, contract_id, roles, pool_assignments: pools.map(pool_id => ({ pool_id })) });
  prisma.staff.findMany = async () => [
    member('NURSE-1', ['Nurse'], ['WARD', 'SURG']),          // keeps WARD, loses SURG
    member('NURSE-2', ['Nurse', 'Charge Nurse'], ['WARD']),
    member('SURGEON', ['Surgeon'], ['SURG']),
    member('NOBODY', [], ['WARD', 'SURG']),                  // no matching role → left out
    member('ROLELESS-POOL', ['Nurse'], ['NOROLE']),          // pool without primary_role → left out
  ];
  const pool = (pool_id, primary_role) => ({ pool_id, primary_role, department_id: 1, ward_id: null, demand_hard: true, demand_configs: [{ demand_matrix: [{ shift: 'E', monday: 1 }] }] });
  prisma.resourcePool.findMany = async () => [pool('WARD', 'Nurse'), pool('SURG', 'Surgeon'), pool('NOROLE', null)];
  prisma.shift.findMany = async () => [{ name: 'Early', alias: 'E' }];
  prisma.contract.findMany = async () => [{ contract_id: 'DYNAMIC', type: 'DYNAMIC', configuration: {} }];
  prisma.forbiddenPattern.findFirst = async () => null;
  prisma.rostering.findUnique = async () => null;
  prisma.leaveShiftRequest.findMany = async () => [];
  const [payload] = await payloads.prepareSchedulePayload(5);
  assert.deepEqual(Object.keys(payload.employee_profiles).sort(), ['NURSE-1', 'NURSE-2', 'SURGEON']);
  assert.deepEqual(payload.employee_profiles['NURSE-1'].pools, ['WARD']);
  assert.deepEqual(payload.employee_profiles.SURGEON.pools, ['SURG']);
  // every staff member's pools now have a role that is in their roles_distribution
  for (const p of Object.values(payload.employee_profiles)) {
    for (const poolId of p.pools) assert.ok(payload.pool_role_map[poolId] in p.roles_distribution);
  }
  assert.equal(payload.shift_requirements.NOROLE, undefined, 'a pool nobody can work gets no demand');
  assert.deepEqual(Object.keys(payload.pool_role_map).sort(), ['SURG', 'WARD'], 'nor a pool_role_map / pool_demand_hard entry');
  assert.deepEqual(Object.keys(payload.pool_demand_hard).sort(), ['SURG', 'WARD']);
});

test('contract pattern rules are sent with forbidden: true (the solver only reports forbidden patterns)', async () => {
  prisma.staff.findMany = async () => [
    { id: 1, staff_id: 'EMP-1', contract_id: 'DYNAMIC', roles: ['Nurse'], pool_assignments: [{ pool_id: 'POOL-1' }] },
    { id: 2, staff_id: 'EMP-2', contract_id: 'DYNAMIC', roles: ['Nurse'], pool_assignments: [{ pool_id: 'POOL-1' }] },
  ];
  prisma.resourcePool.findMany = async () => [{ pool_id: 'POOL-1', primary_role: 'Nurse', demand_configs: [] }];
  prisma.shift.findMany = async () => [{ name: 'Early', alias: 'E' }, { name: 'Late', alias: 'L' }];
  prisma.contract.findMany = async () => [{ contract_id: 'DYNAMIC', type: 'DYNAMIC', configuration: {} }];
  prisma.forbiddenPattern.findFirst = async () => ({ forbidden_patterns: [
    { name: 'late_followed_early', active: true, hard: false, pattern: ['L', 'E'] },
    { name: 'kept_as_preferred', active: true, hard: false, pattern: ['E', 'L'], forbidden: false },
    { name: 'max_consecutive_working_days', active: true, hard: true, value: 5 },
  ] });
  prisma.rostering.findUnique = async () => null;
  prisma.rostering.findMany = async () => [];
  prisma.leaveShiftRequest.findMany = async () => [];
  const [payload] = await payloads.prepareSchedulePayload(5, { triggerDate: new Date('2099-11-01'), poolIds: ['POOL-1'] });
  const rules = Object.fromEntries(payload.contracts.DYNAMIC.map(r => [r.name, r]));
  assert.equal(rules.late_followed_early.forbidden, true);
  assert.equal(rules.kept_as_preferred.forbidden, false);
  assert.equal(rules.max_consecutive_working_days, undefined, 'non-pattern entries are not added as pattern rules');
});
