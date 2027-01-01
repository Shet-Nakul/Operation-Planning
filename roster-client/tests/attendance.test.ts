import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { buildRegister, mergePoolRosterings, startOfWeekIso, summarizeRegister } from '../src/lib/attendanceRegister';
import { createAttendance, deleteAttendance, getAttendance, updateAttendance } from '../src/services/api-attendance';
import { clearAuthSession, setAuthSession } from '../src/services/api-core';

const originalFetch = globalThis.fetch;
const attendanceId = '3f2b8c1e-7a4d-4e9b-9c61-2d5e8f0a1b7c';
const attendance = {
  id: attendanceId,
  organization_id: 42,
  staff_id: 'STAFF-0020',
  staff_name: 'Jessica Moore',
  shift_id: 3,
  shift_name: 'Day',
  shift_alias: 'D',
  date: '2026-12-19',
  status: 'PRESENT' as const,
  created_by: 5,
  created_by_name: 'Org Admin',
  updated_by: 5,
  updated_by_name: 'Org Admin',
  created_at: '2026-12-19T08:00:00.000Z',
  updated_at: '2026-12-19T08:00:00.000Z',
};

afterEach(() => {
  globalThis.fetch = originalFetch;
  clearAuthSession();
});

function authenticate() {
  setAuthSession({
    accessToken: 'access',
    user: { id: 5, first_name: 'Admin', email: 'admin@example.test', role: 'ADMIN', organization_id: 42 },
  });
}

test('attendance list supports bounded pool-week filters', async () => {
  authenticate();
  let requestedUrl = '';
  globalThis.fetch = async input => {
    requestedUrl = String(input);
    return Response.json({ success: true, data: [attendance] });
  };

  assert.deepEqual(await getAttendance({ staffId: 'STAFF-0020', from: '2026-12-14', to: '2026-12-20' }), [attendance]);
  assert.equal(requestedUrl, '/api/attendance?staffId=STAFF-0020&from=2026-12-14&to=2026-12-20');
});

test('attendance writes send only API-supported fields and preserve UUIDs', async () => {
  authenticate();
  const requests: { url: string; method: string; body: unknown }[] = [];
  globalThis.fetch = async (input, init) => {
    requests.push({
      url: String(input),
      method: String(init?.method),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    return Response.json({ success: true, data: attendance });
  };

  await createAttendance({ staff_id: 'STAFF-0020', shift_id: 3, date: '2026-12-19', status: 'PRESENT' });
  await updateAttendance(attendanceId, { status: 'ABSENT' });

  assert.deepEqual(requests, [
    {
      url: '/api/attendance',
      method: 'POST',
      body: { staff_id: 'STAFF-0020', shift_id: 3, date: '2026-12-19', status: 'PRESENT' },
    },
    {
      url: `/api/attendance/${attendanceId}`,
      method: 'PUT',
      body: { status: 'ABSENT' },
    },
  ]);
});

test('attendance corrections and deletion use the record UUID', async () => {
  authenticate();
  const requests: { method: string; url: string; body: unknown }[] = [];
  globalThis.fetch = async (input, init) => {
    requests.push({ method: String(init?.method), url: String(input), body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return Response.json({ success: true, data: attendance });
  };
  await updateAttendance(attendanceId, { date: '2026-12-18', shift_id: 4, status: 'ABSENT' });
  await deleteAttendance(attendanceId);
  assert.deepEqual(requests, [
    { method: 'PUT', url: `/api/attendance/${attendanceId}`, body: { date: '2026-12-18', shift_id: 4, status: 'ABSENT' } },
    { method: 'DELETE', url: `/api/attendance/${attendanceId}`, body: undefined },
  ]);
});

const shifts = [
  { id: 3, organization_id: 42, name: 'Day', alias: 'D', start_time: '08:00', end_time: '16:00', status: 'ACTIVE' },
  { id: 4, organization_id: 42, name: 'Night', alias: 'N', start_time: '20:00', end_time: '08:00', status: 'INACTIVE' },
];
const employees = [
  { staff_id: 'STAFF-0020', name: 'Jessica Moore', role: 'Nurse' },
  { staff_id: 'STAFF-0021', name: 'Mark Ellis', role: 'Nurse' },
];

test('register groups rostered staff by shift and attaches recorded attendance', () => {
  const groups = buildRegister(
    { D: ['STAFF-0020', '#STAFF-0021'], N: ['STAFF-0021'] },
    shifts,
    employees,
    [{ ...attendance, staff_id: 'STAFF-0021', status: 'ABSENT' }],
  );

  assert.deepEqual(groups.map(group => [group.label, group.rows.map(row => [row.staffId, row.record?.status ?? null, row.markable])]), [
    ['Day', [['STAFF-0020', null, true], ['STAFF-0021', 'ABSENT', true]]],
    ['Night', [['STAFF-0021', null, false]]],
  ]);
  assert.deepEqual(summarizeRegister(groups), { total: 3, present: 0, absent: 1, unmarked: 2 });
});

test('register keeps attendance recorded for staff who are not on the roster', () => {
  const groups = buildRegister({}, shifts, employees, [attendance]);
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].rows.map(row => [row.staffId, row.scheduled, row.record?.id]), [['STAFF-0020', false, attendanceId]]);
});

test('pool roster runs are merged with later runs taking precedence', () => {
  const merged = mergePoolRosterings([
    { id: 2, organization_id: 42, year: 2026, month: 12, created_at: '2026-12-02T00:00:00Z', pool_centric: { P1: { '2026-12-10': { N: ['STAFF-0020'] } } } },
    { id: 1, organization_id: 42, year: 2026, month: 11, created_at: '2026-11-01T00:00:00Z', pool_centric: { P1: { '2026-12-10': { D: ['STAFF-0020'] }, '2026-11-30': { D: ['STAFF-0021'] } } } },
  ], 'P1');
  assert.deepEqual(merged, { '2026-11-30': { D: ['STAFF-0021'] }, '2026-12-10': { N: ['STAFF-0020'] } });
  assert.equal(startOfWeekIso('2026-12-20'), '2026-12-14');
});
