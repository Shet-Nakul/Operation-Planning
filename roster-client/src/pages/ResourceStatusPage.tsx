import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useAppStore } from '../context/AppStoreContext';
import { getPools, type ServerPoolListItem } from '../services/api-pools';
import { getPoolResourceStatuses, getRenewablePoolDetail, getRenewablePools, type PoolResourceStatus, type RenewablePool, type RenewablePoolDetail } from '../services/api-resource-status';

type Kind = 'pool' | 'renewable';

export default function ResourceStatusPage() {
  const { activeOrgId } = useAppStore();
  const [kind, setKind] = useState<Kind>('pool');
  const [pools, setPools] = useState<Array<Pick<ServerPoolListItem, 'pool_id' | 'pool_name'> | RenewablePool>>([]);
  const [poolId, setPoolId] = useState('');
  const [poolResources, setPoolResources] = useState<PoolResourceStatus[]>([]);
  const [renewable, setRenewable] = useState<RenewablePoolDetail | null>(null);
  const [listError, setListError] = useState('');
  const [listLoading, setListLoading] = useState(false);
  const [listTick, setListTick] = useState(0);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setPools([]); setPoolId(''); setListError(''); setListLoading(true);
    const request = kind === 'pool' ? getPools({ orgId: activeOrgId }) : getRenewablePools(activeOrgId);
    request.then(rows => {
      if (!Array.isArray(rows)) throw new Error('Invalid pool list response');
      if (!cancelled) { setPools(rows); setPoolId(rows[0]?.pool_id ?? ''); }
    }).catch(reason => { if (!cancelled) setListError(reason instanceof Error ? reason.message : 'Unable to load pools'); })
      .finally(() => { if (!cancelled) setListLoading(false); });
    return () => { cancelled = true; };
  }, [activeOrgId, kind, listTick]);

  useEffect(() => {
    let cancelled = false;
    setPoolResources([]); setRenewable(null); setError('');
    if (!poolId) { setLoading(false); return; }
    setLoading(true);
    const request = kind === 'pool'
      ? getPoolResourceStatuses(poolId).then(rows => {
        if (!Array.isArray(rows)) throw new Error('Invalid pool resource response');
        if (!cancelled) setPoolResources(rows);
      })
      : getRenewablePoolDetail(poolId).then(detail => {
        if (!Array.isArray(detail.units)) throw new Error('Invalid renewable pool response');
        if (!cancelled) setRenewable(detail);
      });
    request.catch(reason => { if (!cancelled) setError(reason instanceof Error ? reason.message : 'Unable to load resource status'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [kind, poolId, tick]);

  const rows = kind === 'pool'
    ? poolResources.map(resource => ({ id: resource.resource_id, name: resource.name, current: resource.current_state, base: resource.status }))
    : (renewable?.units ?? []).map(unit => ({ id: unit.unit_id, name: unit.variant, current: unit.current_status, base: unit.status }));

  return <div className="space-y-6">
    <header><h1 className="text-3xl font-extrabold text-slate-900">Resource availability</h1><p className="mt-1 text-sm text-slate-500">Live status is calculated by the server when refreshed.</p></header>
    <div className="flex flex-wrap items-end gap-3">
      <label className="text-sm font-bold text-slate-700">Resource type<select value={kind} onChange={event => setKind(event.target.value as Kind)} className="mt-1 block rounded-lg border border-slate-200 bg-white p-2"><option value="pool">Pool resources</option><option value="renewable">Renewable resources</option></select></label>
      <label className="text-sm font-bold text-slate-700">Pool<select value={poolId} onChange={event => setPoolId(event.target.value)} disabled={!pools.length} className="mt-1 block min-w-48 rounded-lg border border-slate-200 bg-white p-2"><option value="">Select a pool</option>{pools.map(pool => <option key={pool.pool_id} value={pool.pool_id}>{pool.pool_name}</option>)}</select></label>
      <button type="button" disabled={!poolId || loading} onClick={() => setTick(value => value + 1)} className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-bold disabled:opacity-50"><RefreshCw size={16} />Refresh</button>
    </div>
    {listError && <p role="alert" className="text-sm text-red-700">Unable to load pools: {listError} <button type="button" className="font-bold underline" onClick={() => setListTick(value => value + 1)}>Try again</button></p>}
    {error && <p role="alert" className="text-sm text-red-700">Unable to load status: {error}</p>}
    {listLoading && <p role="status" className="text-sm text-slate-500">Loading pools...</p>}
    {!listLoading && !listError && !pools.length && <p className="text-sm text-slate-500">No pools available.</p>}
    {loading ? <p role="status" className="text-sm text-slate-500">Loading resource status...</p> : poolId && !error && <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
      <table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="p-4">Resource</th><th className="p-4">Current status</th><th className="p-4">Base status</th></tr></thead>
        <tbody className="divide-y divide-slate-100">{rows.map(row => <tr key={row.id}><td className="p-4 font-bold">{row.name}<span className="block text-xs font-normal text-slate-500">{row.id}</span></td><td className="p-4 font-bold">{row.current || 'Status missing from server response'}</td><td className="p-4">{row.base}</td></tr>)}</tbody>
      </table>
      {!rows.length && <p className="p-6 text-sm text-slate-500">No resources in this pool.</p>}
    </div>}
  </div>;
}
