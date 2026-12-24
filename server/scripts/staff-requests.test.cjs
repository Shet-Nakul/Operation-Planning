require('ts-node').register({ project: require('node:path').join(__dirname, '../tsconfig.json') });
process.env.APP_TIMEZONE = 'UTC'; // the tests compute dates in UTC
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const prisma = require('../src/models/prisma').default;
const workflow = require('../src/controllers/leaveRequestsController');
const { isValidRequestDate } = require('../src/services/staffRequestWorkflow');
const manager = require('../src/services/schedulingProcessManager');

const accounts = [
  { id: 1, organization_id: 5, email: 'staff@example.test', is_active: true, role: { name: 'USER' } },
  { id: 2, organization_id: 5, email: 'supervisor@example.test', is_active: true, role: { name: 'USER' } },
  { id: 3, organization_id: 5, email: 'other@example.test', is_active: true, role: { name: 'USER' } },
];
const members = [
  { id: 10, organization_id: 5, staff_id: 'STAFF-001', name: 'Staff Member', email: accounts[0].email, supervisor: 'Supervisor', pool_assignments: [{ pool_id: 'POOL-1' }] },
  { id: 20, organization_id: 5, staff_id: 'STAFF-002', name: 'Supervisor', email: accounts[1].email, supervisor: null, pool_assignments: [{ pool_id: 'POOL-2' }] },
];
let requests;
let rosters; // 'YYYY-MM' -> Rostering row
let rosterWrites;
let rosteringRunning;
const hydrate = request => ({ ...request, staff: members.find(member => member.id === request.staff_id), leave_type: request.leave_type_id ? { id: 1, name: 'Vacation', entitlement_key: 'yearlyEntitledVacationLeaves' } : null });

beforeEach(() => {
  requests = [];
  rosters = {};
  rosterWrites = [];
  rosteringRunning = false;
  for (const member of members) member.availableEntitlements = {};
  prisma.$transaction = async fn => fn(prisma);
  prisma.$queryRaw = async () => [];
  prisma.staff.findUniqueOrThrow = async ({ where }) => {
    const member = members.find(item => item.id === where.id);
    if (!member) throw new Error('not found');
    return member;
  };
  prisma.staff.update = async ({ where, data }) => Object.assign(members.find(item => item.id === where.id), data);
  manager.getProcessState = () => ({ running: rosteringRunning });
  prisma.rostering.findUnique = async ({ where }) => {
    const { year, month } = where.organization_id_year_month;
    return rosters[`${year}-${String(month).padStart(2, '0')}`] ?? null;
  };
  prisma.rostering.update = async ({ where, data }) => {
    const row = Object.values(rosters).find(item => item.id === where.id);
    Object.assign(row, data);
    rosterWrites.push(where.id);
    return row;
  };
  prisma.user.findFirst = async ({ where }) => accounts.find(account => {
    if (where.organization_id !== account.organization_id) return false;
    return where.id ? account.id === where.id : account.email === where.email.equals;
  });
  prisma.user.findMany = async () => accounts;
  prisma.staff.findMany = async ({ where }) => members.filter(member => member.organization_id === where.organization_id && (!where.OR || where.OR.some(condition => member.id === condition.id || member.staff_id === condition.staff_id || member.name === condition.name || member.email === condition.email?.equals)));
  prisma.staff.findUnique = async ({ where }) => members.find(member => member.staff_id === where.staff_id);
  prisma.leaveType.findFirst = async ({ where }) => where.entitlement_key === 'yearlyEntitledVacationLeaves' ? { id: 1, name: 'Vacation', entitlement_key: 'yearlyEntitledVacationLeaves' } : null;
  prisma.shift.findMany = async () => [{ alias: 'E' }];
  prisma.leaveShiftRequest.create = async ({ data }) => {
    const created = { ...data, id: `00000000-0000-4000-8000-${String(requests.length + 1).padStart(12, '0')}`, created_at: new Date(), updated_at: new Date() };
    requests.push(created);
    return hydrate(created);
  };
  prisma.leaveShiftRequest.findMany = async ({ where }) => requests.filter(request => request.organization_id === where.organization_id && (!where.staff_id || request.staff_id === where.staff_id)).map(hydrate);
  prisma.leaveShiftRequest.findUnique = async ({ where }) => {
    const request = requests.find(item => item.id === where.id);
    return request ? hydrate(request) : null;
  };
  prisma.leaveShiftRequest.findUniqueOrThrow = prisma.leaveShiftRequest.findUnique;
  prisma.leaveShiftRequest.updateMany = async ({ where, data }) => {
    const request = requests.find(item => item.id === where.id && item.status === where.status && (!where.metadata || JSON.stringify(item.metadata) === JSON.stringify(where.metadata.equals)));
    if (!request) return { count: 0 };
    Object.assign(request, data);
    return { count: 1 };
  };
  prisma.leaveShiftRequest.deleteMany = async ({ where }) => {
    const index = requests.findIndex(item => item.id === where.id && item.status === where.status);
    if (index < 0) return { count: 0 };
    requests.splice(index, 1);
    return { count: 1 };
  };
});

async function invoke(handler, userId = 1, body = {}, query = {}, organizationId = 5, role = 'USER') {
  const response = { code: 200, body: null, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; }, send() { return this; } };
  await handler({ user: { id: userId, role, organization_id: organizationId }, body, query, params: { id: '00000000-0000-4000-8000-000000000001' } }, response);
  return response;
}

const isoInDays = n => new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate() + n)).toISOString().slice(0, 10);
// Preferred shifts must start the day after tomorrow or later: 3 days, 5..7 days from now.
const preferred = { staff_id: 'STAFF-001', request_category: 'SHIFT', shift: 'E', start_date: isoInDays(5), end_date: isoInDays(7), reason: 'Prefer early' };
const leave = { staff_id: 'STAFF-001', request_category: 'LEAVE', leave_type_key: 'yearlyEntitledVacationLeaves', start_date: '2026-11-12', end_date: '2026-11-14', reason: 'Family event' };

test('submits pending leave, ignores spoofed reviewers, and reloads saved requests', async () => {
  const submitted = await invoke(workflow.createStaffRequest, 1, { ...leave, metadata: { supervisor_user_ids: [3] } });
  assert.equal(submitted.code, 201);
  assert.equal(submitted.body.data.status, 'PENDING');
  assert.deepEqual(submitted.body.data.metadata.supervisor_user_ids, [2]);
  const loaded = await invoke(workflow.getStaffRequests, 1, {}, { staffId: 'STAFF-001' });
  assert.equal(loaded.body.data.length, 1);
  assert.equal(loaded.body.data[0].can_review, false);
});

test('routes to the assigned supervisor and hides requests from unrelated users', async () => {
  await invoke(workflow.createStaffRequest, 1, leave);
  const supervisor = await invoke(workflow.getStaffRequests, 2);
  assert.equal(supervisor.body.data[0].can_review, true);
  assert.equal((await invoke(workflow.getStaffRequests, 3)).body.data.length, 0);
  assert.equal((await invoke(workflow.getStaffRequestById, 3)).code, 403);
  const team = await invoke(workflow.getSupervisorTeam, 2);
  assert.deepEqual(team.body.data.staff.map(member => member.staff_id), ['STAFF-001']);
});

test('only the supervisor can approve; repeated decisions fail', async () => {
  await invoke(workflow.createStaffRequest, 1, leave);
  assert.equal((await invoke(workflow.updateStaffRequest, 1, { status: 'APPROVED' })).code, 403);
  assert.equal((await invoke(workflow.updateStaffRequest, 3, { status: 'APPROVED' })).code, 403);
  assert.equal((await invoke(workflow.updateStaffRequest, 2, { status: 'APPROVED' })).code, 200);
  assert.equal(requests[0].metadata.updated_by, 2);
  assert.equal((await invoke(workflow.updateStaffRequest, 2, { status: 'REJECTED' })).code, 409);
  assert.equal((await invoke(workflow.getStaffRequests, 1)).body.data[0].status, 'APPROVED');
});

test('only Shift catalog aliases are accepted (no built-in "O")', async () => {
  members[0].availableEntitlements = { yearlyEntitledPreferredShifts: 12 };
  for (const shift of ['O', 'V', 'X']) {
    const refused = await invoke(workflow.createStaffRequest, 1, { ...preferred, shift });
    assert.equal(refused.code, 400);
    assert.match(refused.body.error, /shift aliases/);
  }
  assert.equal(requests.length, 0);
  const submitted = await invoke(workflow.createStaffRequest, 1, preferred);
  assert.equal(submitted.code, 201);
  assert.equal(submitted.body.data.shift, 'E');
});

test('rejects invalid dates, pre-approved submissions, and submitting for others', async () => {
  assert.equal((await invoke(workflow.createStaffRequest, 1, { ...leave, start_date: '2026-02-30' })).code, 400);
  assert.equal((await invoke(workflow.createStaffRequest, 1, { ...leave, end_date: '2026-11-10' })).code, 400);
  assert.equal((await invoke(workflow.createStaffRequest, 1, { ...leave, status: 'APPROVED' })).code, 400);
  assert.equal((await invoke(workflow.createStaffRequest, 3, leave)).code, 403);
  assert.equal((await invoke(workflow.createStaffRequest, 1, leave, {}, 6)).code, 400);
  assert.equal(isValidRequestDate('2024-02-29'), true);
  assert.equal(isValidRequestDate('2026-02-29'), false);
});

test('fails clearly when supervisor account is absent', async () => {
  prisma.user.findMany = async () => [accounts[0], accounts[2]];
  const response = await invoke(workflow.createStaffRequest, 1, leave);
  assert.equal(response.code, 400);
  assert.match(response.body.error, /No active supervisor/);
});

test('withdrawal is requester-only and cannot remove reviewed records', async () => {
  await invoke(workflow.createStaffRequest, 1, leave);
  assert.equal((await invoke(workflow.deleteStaffRequest, 3)).code, 403);
  assert.equal((await invoke(workflow.deleteStaffRequest, 1)).code, 204);
  await invoke(workflow.createStaffRequest, 1, leave);
  await invoke(workflow.updateStaffRequest, 2, { status: 'APPROVED' });
  assert.equal((await invoke(workflow.deleteStaffRequest, 1)).code, 409);
});

test('an assigned admin can approve leave submitted on behalf of another staff member', async () => {
  const originalMember = { ...members[0] };
  Object.assign(members[0], { email: accounts[2].email, supervisor: 'Hospital Admin' });
  prisma.user.findMany = async () => accounts.map(account => ({ ...account, role: { name: 'ADMIN' } }));
  try {
    const submitted = await invoke(workflow.createStaffRequest, 1, leave, {}, 5, 'ADMIN');
    assert.equal(submitted.code, 201);
    assert.deepEqual(submitted.body.data.metadata.supervisor_user_ids, [1, 2]);
    requests[0].metadata.supervisor_user_ids = [2];
    const inbox = await invoke(workflow.getStaffRequests, 1, {}, {}, 5, 'ADMIN');
    assert.equal(inbox.body.data[0].can_review, true);
    assert.equal((await invoke(workflow.updateStaffRequest, 3, { status: 'APPROVED' }, {}, 5, 'ADMIN')).code, 403);
    assert.equal((await invoke(workflow.updateStaffRequest, 1, { status: 'APPROVED' }, {}, 5, 'ADMIN')).code, 200);
  } finally {
    Object.assign(members[0], originalMember);
  }
});

test('pending requests with missing reviewer metadata are reviewable by the assigned supervisor', async () => {
  await invoke(workflow.createStaffRequest, 1, leave);
  delete requests[0].metadata.supervisor_user_ids;
  assert.equal((await invoke(workflow.getStaffRequests, 2)).body.data[0].can_review, true);
  assert.equal((await invoke(workflow.getStaffRequests, 3)).body.data.length, 0);
  assert.equal((await invoke(workflow.updateStaffRequest, 2, { status: 'APPROVED' })).code, 200);
  assert.deepEqual(requests[0].metadata.supervisor_user_ids, [2]);
});

test('reassigned pending requests route only to the current supervisor', async () => {
  await invoke(workflow.createStaffRequest, 1, leave);
  const originalSupervisor = members[0].supervisor;
  members[0].supervisor = accounts[2].email;
  try {
    assert.equal((await invoke(workflow.getStaffRequests, 2)).body.data.length, 0);
    assert.equal((await invoke(workflow.getStaffRequests, 3)).body.data[0].can_review, true);
    assert.equal((await invoke(workflow.updateStaffRequest, 2, { status: 'APPROVED' })).code, 403);
    assert.equal((await invoke(workflow.updateStaffRequest, 3, { status: 'APPROVED' })).code, 200);
  } finally {
    members[0].supervisor = originalSupervisor;
  }
});

const swap = { ...leave, request_category: 'SHIFT', leave_type_key: undefined, shift: 'E', swap: { target_staff_id: 'STAFF-002', preferred_shift: 'E' } };
const admin = { id: 4, organization_id: 5, email: 'admin@example.test', is_active: true, role: { name: 'ADMIN' } };

function enableSwapAdmins(admins = [admin]) {
  prisma.user.findMany = async ({ where }) => [...accounts, ...admins].filter(account =>
    account.organization_id === where.organization_id && account.is_active &&
    (!where.email || account.email.toLowerCase() === where.email.equals.toLowerCase()) &&
    (!where.role || (typeof where.role.name === 'string' ? account.role.name === where.role.name : where.role.name.in.includes(account.role.name))));
}

test('swaps require supervisor approval before hospital admin final approval', async () => {
  enableSwapAdmins();
  const submitted = await invoke(workflow.createStaffRequest, 1, { ...swap, metadata: { stage: 'ADMIN' } });
  assert.equal(submitted.code, 201);
  assert.equal(requests[0].metadata.stage, 'SUPERVISOR');
  assert.equal((await invoke(workflow.getStaffRequests, 2)).body.data[0].can_review, true);
  assert.equal((await invoke(workflow.updateStaffRequest, 4, { status: 'APPROVED' }, {}, 5, 'ADMIN')).code, 403);
  assert.equal((await invoke(workflow.updateStaffRequest, 1, { status: 'APPROVED' })).code, 403);
  const forwarded = await invoke(workflow.updateStaffRequest, 2, { status: 'APPROVED' });
  assert.equal(forwarded.code, 200);
  assert.equal(requests[0].status, 'PENDING');
  assert.equal(requests[0].metadata.stage, 'ADMIN');
  assert.equal(rosterWrites.length, 0);
  assert.equal((await invoke(workflow.getStaffRequests, 2)).body.data[0].can_review, false);
  const originalFindFirst = prisma.user.findFirst;
  prisma.user.findFirst = async args => args.where.id === admin.id ? admin : originalFindFirst(args);
  assert.equal((await invoke(workflow.getStaffRequests, 4, {}, {}, 5, 'ADMIN')).body.data[0].can_review, true);
  assert.equal((await invoke(workflow.updateStaffRequest, 2, { status: 'APPROVED' })).code, 403);
  assert.equal((await invoke(workflow.updateStaffRequest, 4, { status: 'APPROVED' }, {}, 5, 'ADMIN')).code, 200);
  assert.equal(requests[0].status, 'APPROVED');
  assert.equal(requests[0].metadata.supervisor_decision.by, 2);
  assert.equal(requests[0].metadata.admin_decision.by, 4);
  // no roster stored for those dates yet: nothing to swap now, the solver gets the approved swap later
  assert.deepEqual({ ...requests[0].metadata.roster_swap, at: undefined }, { applied_dates: [], not_rostered_dates: ['2026-11-12', '2026-11-13', '2026-11-14'], at: undefined });
  assert.equal(rosterWrites.length, 0);
  assert.equal((await invoke(workflow.updateStaffRequest, 4, { status: 'REJECTED' }, {}, 5, 'ADMIN')).code, 409);
});

test('supervisor and admin rejection each end the swap workflow', async () => {
  enableSwapAdmins();
  await invoke(workflow.createStaffRequest, 1, swap);
  assert.equal((await invoke(workflow.updateStaffRequest, 2, { status: 'REJECTED' })).code, 200);
  assert.equal(requests[0].status, 'REJECTED');
  assert.equal(rosterWrites.length, 0);
  requests = [];
  await invoke(workflow.createStaffRequest, 1, swap);
  await invoke(workflow.updateStaffRequest, 2, { status: 'APPROVED' });
  assert.equal((await invoke(workflow.updateStaffRequest, 4, { status: 'REJECTED' }, {}, 5, 'ADMIN')).code, 200);
  assert.equal(requests[0].status, 'REJECTED');
  assert.equal(rosterWrites.length, 0);
});

test('any current organization admin can finalize even when they submitted on behalf of staff', async () => {
  enableSwapAdmins();
  const secondAdmin = { ...admin, id: 5, email: 'admin2@example.test' };
  const lateAdmin = { ...admin, id: 6, email: 'admin3@example.test' };
  const originalFindFirst = prisma.user.findFirst;
  prisma.user.findFirst = async args => [admin, secondAdmin, lateAdmin].find(account => account.id === args.where.id) || originalFindFirst(args);
  assert.equal((await invoke(workflow.createStaffRequest, 4, swap, {}, 5, 'ADMIN')).code, 201);
  assert.equal((await invoke(workflow.updateStaffRequest, 2, { status: 'APPROVED' })).code, 200);
  enableSwapAdmins([admin, secondAdmin, lateAdmin]);
  for (const account of [admin, secondAdmin, lateAdmin]) {
    const inbox = await invoke(workflow.getStaffRequests, account.id, {}, {}, 5, 'ADMIN');
    assert.equal(inbox.body.data[0].can_review, true);
    const detail = await invoke(workflow.getStaffRequestById, account.id, {}, {}, 5, 'ADMIN');
    assert.equal(detail.body.data.can_review, true);
  }
  assert.equal((await invoke(workflow.updateStaffRequest, 6, { status: 'APPROVED' }, {}, 6, 'ADMIN')).code, 403);
  assert.equal((await invoke(workflow.updateStaffRequest, 6, { status: 'APPROVED' }, {}, 5, 'ADMIN')).code, 200);
  assert.equal(requests[0].status, 'APPROVED');
});

test('a final admin cannot approve their own staff swap', async () => {
  enableSwapAdmins();
  await invoke(workflow.createStaffRequest, 1, swap);
  await invoke(workflow.updateStaffRequest, 2, { status: 'APPROVED' });
  prisma.user.findMany = async () => [{ ...accounts[0], role: { name: 'ADMIN' } }, admin];
  assert.equal((await invoke(workflow.updateStaffRequest, 1, { status: 'APPROVED' }, {}, 5, 'ADMIN')).code, 403);
  assert.equal(rosterWrites.length, 0);
});

test('final approval no longer needs the staff to be in a pool (no rostering re-run)', async () => {
  enableSwapAdmins();
  await invoke(workflow.createStaffRequest, 1, swap);
  await invoke(workflow.updateStaffRequest, 2, { status: 'APPROVED' });
  prisma.staff.findMany = async () => members.map(member => ({ ...member, pool_assignments: [] }));
  const response = await invoke(workflow.updateStaffRequest, 4, { status: 'APPROVED' }, {}, 5, 'ADMIN');
  assert.equal(response.code, 200);
  assert.equal(requests[0].status, 'APPROVED');
});

// Roster for November with STAFF-001 on E in POOL-1 and STAFF-002 on N in POOL-2, plus an unrelated STAFF-009.
function novemberRoster() {
  return {
    id: 77, organization_id: 5, year: 2026, month: 11,
    employee_centric: {
      'STAFF-001': { '2026-11-29': { pool: 'POOL-1', shift: 'E' }, '2026-11-30': { pool: 'POOL-1', shift: 'E' } },
      'STAFF-002': { '2026-11-29': { pool: 'POOL-2', shift: 'N' }, '2026-11-30': { pool: 'POOL-2', shift: 'N' } },
      'STAFF-009': { '2026-11-29': { pool: 'POOL-1', shift: 'E' } },
    },
    pool_centric: {
      'POOL-1': { '2026-11-29': { E: ['STAFF-009', 'STAFF-001'] }, '2026-11-30': { E: ['STAFF-001'] } },
      'POOL-2': { '2026-11-29': { N: ['STAFF-002'] }, '2026-11-30': { N: ['STAFF-002'] } },
    },
    date_centric: {
      '2026-11-29': { 'POOL-1': { E: ['STAFF-009', 'STAFF-001'] }, 'POOL-2': { N: ['STAFF-002'] } },
      '2026-11-30': { 'POOL-1': { E: ['STAFF-001'] }, 'POOL-2': { N: ['STAFF-002'] } },
    },
    stats: {},
  };
}
const nightSwap = { ...swap, start_date: '2026-11-29', end_date: '2026-12-01', swap: { target_staff_id: 'STAFF-002', preferred_shift: 'N' } };

async function approveSwapToAdmin(body = nightSwap) {
  enableSwapAdmins();
  prisma.shift.findMany = async () => [{ alias: 'E' }, { alias: 'N' }];
  assert.equal((await invoke(workflow.createStaffRequest, 1, body)).code, 201);
  assert.equal((await invoke(workflow.updateStaffRequest, 2, { status: 'APPROVED' })).code, 200);
}

test('final swap approval exchanges both staff in the stored roster instead of re-running rostering', async () => {
  rosters['2026-11'] = novemberRoster();
  await approveSwapToAdmin();
  const response = await invoke(workflow.updateStaffRequest, 4, { status: 'APPROVED' }, {}, 5, 'ADMIN');
  assert.equal(response.code, 200);
  assert.equal(response.body.message, 'Swap approved; shifts swapped in the roster');
  const roster = rosters['2026-11'];
  for (const date of ['2026-11-29', '2026-11-30']) {
    assert.deepEqual(roster.employee_centric['STAFF-001'][date], { pool: 'POOL-2', shift: 'N' });
    assert.deepEqual(roster.employee_centric['STAFF-002'][date], { pool: 'POOL-1', shift: 'E' });
    assert.deepEqual(roster.pool_centric['POOL-2'][date].N, ['STAFF-001']);
    assert.deepEqual(roster.date_centric[date]['POOL-2'].N, ['STAFF-001']);
  }
  // pool coverage unchanged, unrelated staff untouched
  assert.deepEqual(roster.pool_centric['POOL-1']['2026-11-29'].E, ['STAFF-009', 'STAFF-002']);
  assert.deepEqual(roster.date_centric['2026-11-29']['POOL-1'].E, ['STAFF-009', 'STAFF-002']);
  assert.deepEqual(roster.employee_centric['STAFF-009'], { '2026-11-29': { pool: 'POOL-1', shift: 'E' } });
  assert.deepEqual(rosterWrites, [77]);
  // December has no roster yet: recorded, applied by the solver later
  assert.deepEqual({ ...requests[0].metadata.roster_swap, at: undefined }, { applied_dates: ['2026-11-29', '2026-11-30'], not_rostered_dates: ['2026-12-01'], at: undefined });
  assert.equal(requests[0].status, 'APPROVED');
});

test('a swap whose shifts no longer match the roster is refused, stays pending, and the roster is unchanged', async () => {
  const roster = novemberRoster();
  roster.employee_centric['STAFF-002']['2026-11-30'] = { pool: null, shift: 'O' }; // colleague is now off that day
  rosters['2026-11'] = roster;
  const before = JSON.stringify(roster);
  await approveSwapToAdmin();
  const response = await invoke(workflow.updateStaffRequest, 4, { status: 'APPROVED' }, {}, 5, 'ADMIN');
  assert.equal(response.code, 409);
  assert.match(response.body.error, /roster no longer matches.*2026-11-30: STAFF-001 E \(POOL-1\), STAFF-002 O/);
  assert.deepEqual(response.body.mismatches.map(m => m.date), ['2026-11-30']);
  assert.equal(requests[0].status, 'PENDING');
  assert.equal(JSON.stringify(rosters['2026-11']), before);
  assert.equal(rosterWrites.length, 0);
});

test('final swap approval waits while a rostering run is in progress', async () => {
  rosters['2026-11'] = novemberRoster();
  await approveSwapToAdmin();
  rosteringRunning = true;
  const response = await invoke(workflow.updateStaffRequest, 4, { status: 'APPROVED' }, {}, 5, 'ADMIN');
  assert.equal(response.code, 409);
  assert.match(response.body.error, /rostering run is in progress/);
  assert.equal(requests[0].status, 'PENDING');
  assert.equal(rosterWrites.length, 0);
  rosteringRunning = false;
  assert.equal((await invoke(workflow.updateStaffRequest, 4, { status: 'APPROVED' }, {}, 5, 'ADMIN')).code, 200);
});

test('rejecting a swap at either stage leaves the roster alone', async () => {
  rosters['2026-11'] = novemberRoster();
  const before = JSON.stringify(rosters['2026-11']);
  await approveSwapToAdmin();
  assert.equal((await invoke(workflow.updateStaffRequest, 4, { status: 'REJECTED' }, {}, 5, 'ADMIN')).code, 200);
  assert.equal(JSON.stringify(rosters['2026-11']), before);
});

test('pending legacy colleague-stage swaps now route to the supervisor first', async () => {
  enableSwapAdmins();
  await invoke(workflow.createStaffRequest, 1, swap);
  requests[0].metadata.stage = 'COLLEAGUE';
  requests[0].metadata.target_user_ids = [3];
  assert.equal((await invoke(workflow.getStaffRequests, 3)).body.data[0].can_review, false);
  assert.equal((await invoke(workflow.updateStaffRequest, 3, { status: 'APPROVED' })).code, 403);
  assert.equal((await invoke(workflow.updateStaffRequest, 2, { status: 'APPROVED' })).code, 200);
  assert.equal(requests[0].metadata.stage, 'ADMIN');
});

test('a concurrent stage transition cannot overwrite the current approval stage', async () => {
  enableSwapAdmins();
  await invoke(workflow.createStaffRequest, 1, swap);
  const update = prisma.leaveShiftRequest.updateMany;
  prisma.leaveShiftRequest.updateMany = async args => {
    requests[0].metadata = { ...requests[0].metadata, stage: 'ADMIN' };
    return update(args);
  };
  assert.equal((await invoke(workflow.updateStaffRequest, 2, { status: 'APPROVED' })).code, 409);
});

test('swap submission fails explicitly when no final admin reviewer exists', async () => {
  const response = await invoke(workflow.createStaffRequest, 1, swap);
  assert.equal(response.code, 400);
  assert.match(response.body.error, /hospital admin/);
  assert.equal(requests.length, 0);
});

test('pending swaps follow a reassigned supervisor instead of stale routing metadata', async () => {
  enableSwapAdmins();
  await invoke(workflow.createStaffRequest, 1, swap);
  const originalSupervisor = members[0].supervisor;
  members[0].supervisor = accounts[2].email;
  try {
    assert.equal((await invoke(workflow.getStaffRequests, 2)).body.data[0].can_review, false);
    assert.equal((await invoke(workflow.getStaffRequests, 3)).body.data[0].can_review, true);
    assert.equal((await invoke(workflow.updateStaffRequest, 2, { status: 'APPROVED' })).code, 403);
    assert.equal((await invoke(workflow.updateStaffRequest, 3, { status: 'APPROVED' })).code, 200);
  } finally {
    members[0].supervisor = originalSupervisor;
  }
});
test('approving leave deducts its days from the staff availableEntitlements', async () => {
  members[0].availableEntitlements = { yearlyEntitledVacationLeaves: 5, yearlyEntitledCasualLeaves: 12 };
  await invoke(workflow.createStaffRequest, 1, leave); // 2026-11-12..14 = 3 days
  assert.equal((await invoke(workflow.updateStaffRequest, 2, { status: 'APPROVED' })).code, 200);
  assert.deepEqual(members[0].availableEntitlements, { yearlyEntitledVacationLeaves: 2, yearlyEntitledCasualLeaves: 12 });
  assert.deepEqual(requests[0].metadata.entitlement_deduction, { applied: true, key: 'yearlyEntitledVacationLeaves', days: 3, before: 5, after: 2 });
});

test('a key used up to 0 is removed when the current contract does not have it, kept when it does', async () => {
  const originalFindFirst = prisma.contract.findFirst;
  try {
    members[0].contract_id = 'C-1';
    for (const [contractKeys, expected] of [
      [{ yearlyEntitledCasualLeaves: 12 }, { yearlyEntitledCasualLeaves: 12 }],
      [{ yearlyEntitledCasualLeaves: 12, yearlyEntitledVacationLeaves: 3 }, { yearlyEntitledVacationLeaves: 0, yearlyEntitledCasualLeaves: 12 }],
    ]) {
      requests = [];
      prisma.contract.findFirst = async () => ({ configuration: { annualEntitlements: contractKeys } });
      members[0].availableEntitlements = { yearlyEntitledVacationLeaves: 3, yearlyEntitledCasualLeaves: 12 };
      await invoke(workflow.createStaffRequest, 1, leave); // 3 days
      assert.equal((await invoke(workflow.updateStaffRequest, 2, { status: 'APPROVED' })).code, 200);
      assert.deepEqual(members[0].availableEntitlements, expected);
    }
  } finally {
    prisma.contract.findFirst = originalFindFirst;
    delete members[0].contract_id;
  }
});

test('approval is refused when the leave balance is too low, and nothing changes', async () => {
  members[0].availableEntitlements = { yearlyEntitledVacationLeaves: 2 };
  await invoke(workflow.createStaffRequest, 1, leave); // needs 3
  const response = await invoke(workflow.updateStaffRequest, 2, { status: 'APPROVED' });
  assert.equal(response.code, 409);
  assert.match(response.body.error, /yearlyEntitledVacationLeaves.*3 day\(s\).*only 2/);
  assert.equal(requests[0].status, 'PENDING');
  assert.deepEqual(members[0].availableEntitlements, { yearlyEntitledVacationLeaves: 2 });
  // Rejecting is still possible.
  assert.equal((await invoke(workflow.updateStaffRequest, 2, { status: 'REJECTED' })).code, 200);
});



test('a preferred shift that passes every check is approved on apply and its days are deducted', async () => {
  members[0].availableEntitlements = { yearlyEntitledPreferredShifts: 12, yearlyEntitledVacationLeaves: 5 };
  const submitted = await invoke(workflow.createStaffRequest, 1, preferred);
  assert.equal(submitted.code, 201);
  assert.equal(submitted.body.data.status, 'APPROVED');
  assert.match(submitted.body.message, /approved automatically; 3 day\(s\) taken from yearlyEntitledPreferredShifts/);
  assert.equal(requests[0].metadata.auto_approved, true);
  assert.ok(requests[0].metadata.reviewed_at);
  assert.deepEqual(members[0].availableEntitlements, { yearlyEntitledPreferredShifts: 9, yearlyEntitledVacationLeaves: 5 });
  assert.deepEqual(requests[0].metadata.entitlement_deduction, { applied: true, charged_on: 'APPLY', key: 'yearlyEntitledPreferredShifts', days: 3, before: 12, after: 9 });
  // already decided: no second review, no withdrawal, no further balance change
  assert.equal((await invoke(workflow.updateStaffRequest, 2, { status: 'APPROVED' })).code, 409);
  assert.equal((await invoke(workflow.updateStaffRequest, 2, { status: 'REJECTED' })).code, 409);
  assert.equal((await invoke(workflow.deleteStaffRequest, 1)).code, 409);
  assert.deepEqual(members[0].availableEntitlements, { yearlyEntitledPreferredShifts: 9, yearlyEntitledVacationLeaves: 5 });
});

test('a preferred shift is auto-approved even when no supervisor account is linked', async () => {
  const original = members[0].supervisor;
  members[0].supervisor = null;
  try {
    members[0].availableEntitlements = { yearlyEntitledPreferredShifts: 12 };
    const submitted = await invoke(workflow.createStaffRequest, 1, preferred);
    assert.equal(submitted.code, 201);
    assert.equal(submitted.body.data.status, 'APPROVED');
    // leave still needs a supervisor
    assert.equal((await invoke(workflow.createStaffRequest, 1, leave)).code, 400);
  } finally {
    members[0].supervisor = original;
  }
});

test('a preferred shift is refused on apply without a PreferredShifts key, or with 0 / too few left', async () => {
  members[0].availableEntitlements = { yearlyEntitledVacationLeaves: 5 };
  let response = await invoke(workflow.createStaffRequest, 1, preferred);
  assert.equal(response.code, 400);
  assert.match(response.body.error, /no preferred-shift entitlement/);
  members[0].availableEntitlements = { yearlyEntitledPreferredShifts: 0 };
  response = await invoke(workflow.createStaffRequest, 1, preferred);
  assert.equal(response.code, 409);
  assert.match(response.body.error, /No preferred shifts left \(yearlyEntitledPreferredShifts: 0\)/);
  members[0].availableEntitlements = { yearlyEntitledPreferredShifts: 2 };
  response = await invoke(workflow.createStaffRequest, 1, preferred);
  assert.equal(response.code, 409);
  assert.match(response.body.error, /needs 3 day\(s\) but yearlyEntitledPreferredShifts has only 2/);
  assert.equal(requests.length, 0);
  assert.deepEqual(members[0].availableEntitlements, { yearlyEntitledPreferredShifts: 2 });
});

test('monthly and yearly PreferredShifts keys: monthly first, then yearly, or the one the request names', async () => {
  members[0].availableEntitlements = { yearlyEntitledPreferredShifts: 12, monthlyEntitledPreferredShifts: 4 };
  await invoke(workflow.createStaffRequest, 1, preferred);
  assert.deepEqual(members[0].availableEntitlements, { yearlyEntitledPreferredShifts: 12, monthlyEntitledPreferredShifts: 1 });
  // monthly has only 1 left, so the next 3-day request uses yearly
  await invoke(workflow.createStaffRequest, 1, preferred);
  assert.deepEqual(members[0].availableEntitlements, { yearlyEntitledPreferredShifts: 9, monthlyEntitledPreferredShifts: 1 });
  // named key
  members[0].availableEntitlements = { yearlyEntitledPreferredShifts: 12, monthlyEntitledPreferredShifts: 4 };
  await invoke(workflow.createStaffRequest, 1, { ...preferred, entitlement_key: 'yearlyEntitledPreferredShifts' });
  assert.deepEqual(members[0].availableEntitlements, { yearlyEntitledPreferredShifts: 9, monthlyEntitledPreferredShifts: 4 });
  // named key the staff member doesn't hold, or not a PreferredShifts key
  let response = await invoke(workflow.createStaffRequest, 1, { ...preferred, entitlement_key: 'monthlyEntitledNightPreferredShifts' });
  assert.equal(response.code, 400);
  assert.match(response.body.error, /not in this staff member's availableEntitlements/);
  response = await invoke(workflow.createStaffRequest, 1, { ...preferred, entitlement_key: 'yearlyEntitledVacationLeaves' });
  assert.equal(response.code, 400);
  assert.match(response.body.error, /PreferredShifts/);
});

test('a pending preferred shift from before auto-approval is still deducted on approval', async () => {
  members[0].availableEntitlements = { monthlyEntitledPreferredShifts: 1, yearlyEntitledPreferredShifts: 12 };
  requests.push({ id: '00000000-0000-4000-8000-000000000001', organization_id: 5, staff_id: 10, request_type: 'SHIFT', shift_preference: 'E', start_date: preferred.start_date, end_date: preferred.end_date, status: 'PENDING', metadata: { pool_id: null, requested_by: 1, supervisor_user_ids: [2] } });
  assert.equal((await invoke(workflow.updateStaffRequest, 2, { status: 'APPROVED' })).code, 200);
  assert.deepEqual(members[0].availableEntitlements, { monthlyEntitledPreferredShifts: 1, yearlyEntitledPreferredShifts: 9 });
});

test('entitlement_key is refused on LEAVE and on swaps', async () => {
  assert.equal((await invoke(workflow.createStaffRequest, 1, { ...leave, entitlement_key: 'yearlyEntitledPreferredShifts' })).code, 400);
  assert.equal((await invoke(workflow.createStaffRequest, 1, { ...preferred, entitlement_key: 'yearlyEntitledPreferredShifts', swap: { target_staff_id: 'STAFF-002', preferred_shift: 'E' } })).code, 400);
});

test('leave whose key the staff member does not have is approved without a deduction', async () => {
  members[0].availableEntitlements = { yearlyEntitledCasualLeaves: 12 };
  await invoke(workflow.createStaffRequest, 1, leave);
  assert.equal((await invoke(workflow.updateStaffRequest, 2, { status: 'APPROVED' })).code, 200);
  assert.deepEqual(members[0].availableEntitlements, { yearlyEntitledCasualLeaves: 12 });
  assert.deepEqual(requests[0].metadata.entitlement_deduction, { applied: false, key: 'yearlyEntitledVacationLeaves', days: 3, reason: 'not-tracked' });
});

test('rejecting a request does not change availableEntitlements', async () => {
  members[0].availableEntitlements = { yearlyEntitledVacationLeaves: 5 };
  await invoke(workflow.createStaffRequest, 1, leave);
  assert.equal((await invoke(workflow.updateStaffRequest, 2, { status: 'REJECTED' })).code, 200);
  assert.deepEqual(members[0].availableEntitlements, { yearlyEntitledVacationLeaves: 5 });
});

test('a request id that is not a UUID is rejected with 400', async () => {
  const response = { code: 200, body: null, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
  await workflow.getStaffRequestById({ user: { id: 1, role: 'USER', organization_id: 5 }, body: {}, query: {}, params: { id: '12' } }, response);
  assert.equal(response.code, 400);
  assert.match(response.body.error, /UUID/);
});

test('a preferred shift cannot start in the past, today or tomorrow; the day after tomorrow is the earliest', async () => {
  members[0].availableEntitlements = { yearlyEntitledPreferredShifts: 12 };
  for (const offset of [-1, 0, 1]) {
    const response = await invoke(workflow.createStaffRequest, 1, { ...preferred, start_date: isoInDays(offset), end_date: isoInDays(3) });
    assert.equal(response.code, 400);
    assert.match(response.body.error, new RegExp(`past days, today or tomorrow: start_date must be ${isoInDays(2)} or later`));
  }
  assert.equal(requests.length, 0);
  assert.deepEqual(members[0].availableEntitlements, { yearlyEntitledPreferredShifts: 12 });
  assert.equal((await invoke(workflow.createStaffRequest, 1, { ...preferred, start_date: isoInDays(2), end_date: isoInDays(2) })).code, 201);
  assert.deepEqual(members[0].availableEntitlements, { yearlyEntitledPreferredShifts: 11 });
  assert.equal(workflow.earliestPreferredShiftDate(new Date('2026-12-31T23:30:00Z'), 'UTC'), '2027-01-02');
  // 23:30 UTC on 23 Dec is already 24 Dec in India, so the earliest day is 26 Dec there.
  assert.equal(workflow.earliestPreferredShiftDate(new Date('2026-12-23T23:30:00Z'), 'Asia/Kolkata'), '2026-12-26');
  assert.equal(workflow.earliestPreferredShiftDate(new Date('2026-12-23T23:30:00Z'), 'Not/AZone'), '2026-12-25');
});

test('a swap must ask for a Shift catalog alias too ("O" is refused)', async () => {
  enableSwapAdmins();
  const response = await invoke(workflow.createStaffRequest, 1, { ...swap, swap: { ...swap.swap, preferred_shift: 'O' } });
  assert.equal(response.code, 400);
  assert.match(response.body.error, /swap\.preferred_shift must be one of the organization's shift aliases/);
  assert.equal(requests.length, 0);
});
