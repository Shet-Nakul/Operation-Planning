import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { getPoolResourceStatuses, getRenewablePoolDetail, getRenewablePools } from '../src/services/api-resource-status';
import { clearAuthSession, setAuthSession } from '../src/services/api-core';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; clearAuthSession(); });

test('resource status reads use the pool-specific endpoints and preserve live states', async () => {
  setAuthSession({ accessToken: 'access', user: { id: 5, first_name: 'Admin', email: 'admin@example.test', role: 'ADMIN', organization_id: 42 } });
  const urls: string[] = [];
  globalThis.fetch = async input => {
    const url = String(input); urls.push(url);
    if (url.includes('/api/pools/')) return Response.json({ success: true, data: [{ resource_id: 'r1', name: 'Room', status: 'AVAILABLE', current_state: 'RESERVED' }] });
    if (url.includes('?orgId=')) return Response.json([{ pool_id: 'p/1', pool_name: 'Equipment' }]);
    return Response.json({ pool_id: 'p/1', units: [{ unit_id: 'u1', status: 'AVAILABLE', current_status: 'BLOCKED' }] });
  };
  assert.equal((await getPoolResourceStatuses('p/1'))[0].current_state, 'RESERVED');
  assert.equal((await getRenewablePools(42))[0].pool_id, 'p/1');
  assert.equal((await getRenewablePoolDetail('p/1')).units[0].current_status, 'BLOCKED');
  assert.deepEqual(urls, ['/api/pools/p%2F1/resources', '/api/resources/pools?orgId=42', '/api/resources/pools/p%2F1']);
});
