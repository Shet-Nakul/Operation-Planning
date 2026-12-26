import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createPool, updatePoolWard } from '../src/services/api-pools';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

test('creating a pool sends its optional ward assignment', async () => {
  let body: Record<string, unknown> = {};
  globalThis.fetch = async (_input, init) => {
    body = JSON.parse(String(init?.body));
    return Response.json({ success: true, data: { pool_id: 'P1', ward_id: 7, ward: 'Ward A' } });
  };
  const result = await createPool({ organization_id: 1, pool_name: 'Nursing', ward_id: 7 });
  assert.equal(body.ward_id, 7);
  assert.equal(result.ward, 'Ward A');
});

test('updating a pool assigns or clears its ward and reports errors', async () => {
  const requests: Array<{ url: string; method: string | undefined; body: unknown }> = [];
  globalThis.fetch = async (input, init) => {
    requests.push({ url: String(input), method: init?.method, body: JSON.parse(String(init?.body)) });
    if (requests.length === 3) return Response.json({ error: 'Invalid ward' }, { status: 400 });
    return Response.json({ success: true, data: { ward_id: requests.length === 1 ? 7 : null } });
  };
  await updatePoolWard('pool/1', 7);
  await updatePoolWard('pool/1', null);
  await assert.rejects(updatePoolWard('pool/1', 9), /Invalid ward/);
  assert.deepEqual(requests.map(({ url, method, body }) => ({ url, method, body })), [
    { url: '/api/pools/pool%2F1', method: 'PUT', body: { ward_id: 7 } },
    { url: '/api/pools/pool%2F1', method: 'PUT', body: { ward_id: null } },
    { url: '/api/pools/pool%2F1', method: 'PUT', body: { ward_id: 9 } },
  ]);
});
