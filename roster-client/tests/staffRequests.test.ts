import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { deleteStaffRequest, reviewStaffRequest } from '../src/services/api-staff-requests';
import { clearAuthSession, setAuthSession } from '../src/services/api-core';

const originalFetch = globalThis.fetch;
const requestId = '00000000-0000-4000-8000-000000000007';
(globalThis as { window?: EventTarget }).window ??= new EventTarget();

afterEach(() => {
  globalThis.fetch = originalFetch;
  clearAuthSession();
});

test('staff request review and withdrawal address the request by its UUID', async () => {
  setAuthSession({
    accessToken: 'access',
    user: { id: 5, first_name: 'Admin', email: 'admin@example.test', role: 'ADMIN', organization_id: 42 },
  });
  const requests: { url: string; method: string }[] = [];
  globalThis.fetch = async (input, init) => {
    requests.push({ url: String(input), method: String(init?.method) });
    return init?.method === 'DELETE'
      ? Response.json({ success: true })
      : Response.json({ success: true, data: { id: requestId, status: 'APPROVED' } });
  };

  const saved = await reviewStaffRequest(requestId, 'APPROVED');
  await deleteStaffRequest(requestId);

  assert.equal(saved.id, requestId);
  assert.deepEqual(requests, [
    { url: `/api/staff-requests/${requestId}`, method: 'PUT' },
    { url: `/api/staff-requests/${requestId}`, method: 'DELETE' },
  ]);
});
