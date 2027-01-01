import { useEffect, useState } from 'react';
import { Activity, Building2, MapPin, Package, RefreshCw, RotateCcw } from 'lucide-react';
import CatalogSelect from '../components/ui/CatalogSelect';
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
    setPools([]);
    setPoolId('');
    setListError('');
    setListLoading(true);
    const request = kind === 'pool' ? getPools({ orgId: activeOrgId }) : getRenewablePools(activeOrgId);
    request.then(rows => {
      if (!Array.isArray(rows)) throw new Error('Invalid pool list response');
      if (!cancelled) {
        setPools(rows);
        setPoolId(rows[0]?.pool_id ?? '');
      }
    }).catch(reason => {
      if (!cancelled) setListError(reason instanceof Error ? reason.message : 'Unable to load pools');
    }).finally(() => {
      if (!cancelled) setListLoading(false);
    });
    return () => { cancelled = true; };
  }, [activeOrgId, kind, listTick]);

  useEffect(() => {
    let cancelled = false;
    setPoolResources([]);
    setRenewable(null);
    setError('');
    if (!poolId) {
      setLoading(false);
      return;
    }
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
    request.catch(reason => {
      if (!cancelled) setError(reason instanceof Error ? reason.message : 'Unable to load resource status');
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [kind, poolId, tick]);

  const rows = kind === 'pool'
    ? poolResources.map(resource => ({ id: resource.resource_id, name: resource.name, current: resource.current_state, base: resource.status }))
    : (renewable?.units ?? []).map(unit => ({ id: unit.unit_id, name: unit.variant, current: unit.current_status, base: unit.status }));
  const selectedPool = pools.find(pool => pool.pool_id === poolId);

  return <div className="space-y-8 pb-12">
    <header className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-start gap-4">
        <div className="hidden sm:flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-blue-50 text-blue-700">
          <Activity size={24} aria-hidden="true" />
        </div>
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight text-slate-900">Resource availability</h1>
          <p className="mt-1 text-sm text-slate-500">Review live resource status by pool. Status is calculated by the server when refreshed.</p>
        </div>
      </div>
      <button
        type="button"
        disabled={!poolId || loading || listLoading}
        onClick={() => setTick(value => value + 1)}
        className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-primary px-5 py-3 text-sm font-bold text-on-primary shadow-lg shadow-primary/20 transition-all hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <RefreshCw size={17} className={loading ? 'animate-spin' : ''} />
        Refresh status
      </button>
    </header>

    <section className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6" aria-labelledby="resource-filters-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="resource-filters-title" className="text-sm font-bold text-slate-900">Resource filters</h2>
          <p className="mt-1 text-xs text-slate-500">Choose the resource group you want to review.</p>
        </div>
        {selectedPool && <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-600">{selectedPool.pool_name}</span>}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <button
          type="button"
          aria-pressed={kind === 'pool'}
          onClick={() => setKind('pool')}
          className={`flex items-center gap-3 rounded-xl border p-4 text-left transition-colors ${kind === 'pool' ? 'border-blue-300 bg-blue-50 text-blue-800 ring-1 ring-inset ring-blue-100' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}
        >
          <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${kind === 'pool' ? 'bg-white text-blue-700' : 'bg-slate-100 text-slate-500'}`}><Building2 size={20} aria-hidden="true" /></span>
          <span><span className="block text-sm font-bold">Pool resources</span><span className="mt-0.5 block text-xs text-slate-500">Staff pool resource status</span></span>
        </button>
        <button
          type="button"
          aria-pressed={kind === 'renewable'}
          onClick={() => setKind('renewable')}
          className={`flex items-center gap-3 rounded-xl border p-4 text-left transition-colors ${kind === 'renewable' ? 'border-blue-300 bg-blue-50 text-blue-800 ring-1 ring-inset ring-blue-100' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}
        >
          <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${kind === 'renewable' ? 'bg-white text-blue-700' : 'bg-slate-100 text-slate-500'}`}><Package size={20} aria-hidden="true" /></span>
          <span><span className="block text-sm font-bold">Renewable resources</span><span className="mt-0.5 block text-xs text-slate-500">Beds, rooms, devices, and more</span></span>
        </button>
      </div>

      <div className="max-w-xl">
        <label htmlFor="availability-pool" className="mb-2 block text-[10px] font-bold uppercase tracking-wider text-slate-500">Pool</label>
        <CatalogSelect
          id="availability-pool"
          value={poolId}
          onChange={setPoolId}
          disabled={listLoading || !pools.length}
          options={pools.map(pool => ({ value: pool.pool_id, label: pool.pool_name }))}
          placeholder="Select a pool"
          emptyLabel="No pools available"
          className="w-full"
        />
      </div>
    </section>

    {listError && <div role="alert" className="flex flex-col gap-3 rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-800 sm:flex-row sm:items-center sm:justify-between">
      <p>Unable to load pools: {listError}</p>
      <button type="button" className="inline-flex items-center gap-2 font-bold underline underline-offset-2" onClick={() => setListTick(value => value + 1)}>
        <RotateCcw size={15} /> Try again
      </button>
    </div>}

    {error && <div role="alert" className="rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-800">
      <p className="font-bold">Unable to load resource status</p>
      <p className="mt-1">{error}</p>
    </div>}

    {listLoading && <div role="status" className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm font-medium text-slate-500 shadow-sm">
      <RefreshCw size={20} className="mx-auto mb-3 animate-spin text-blue-700" aria-hidden="true" />Loading pools…
    </div>}

    {!listLoading && !listError && !pools.length && <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
      <Package size={28} className="mx-auto mb-3 text-slate-400" aria-hidden="true" />
      <h2 className="font-bold text-slate-800">No pools available</h2>
      <p className="mt-1 text-sm text-slate-500">There are no pools of this resource type to show.</p>
    </div>}

    {kind === 'renewable' && renewable && !loading && !error && <section aria-label="Pool summary" className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {[
        { label: 'Total capacity', value: renewable.total_capacity },
        { label: 'Available', value: renewable.available },
        { label: 'In use', value: renewable.in_use },
        { label: 'In maintenance', value: renewable.in_maintenance },
      ].map(metric => <div key={metric.label} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">{metric.label}</p>
        <p className="mt-2 text-2xl font-extrabold text-slate-900">{metric.value}</p>
      </div>)}
    </section>}

    {loading && !listLoading && <div role="status" className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm font-medium text-slate-500 shadow-sm">
      <RefreshCw size={20} className="mx-auto mb-3 animate-spin text-blue-700" aria-hidden="true" />Loading resource status…
    </div>}

    {!listLoading && !listError && poolId && !loading && !error && <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/50 px-5 py-4 sm:px-6">
        <div>
          <h2 className="font-bold text-slate-900">Resource status</h2>
          <p className="mt-1 text-xs text-slate-500">{selectedPool?.pool_name ?? 'Selected pool'}{renewable?.resource_type ? ` · ${renewable.resource_type}` : ''}</p>
        </div>
        <span className="rounded-full bg-blue-50 px-3 py-1 text-xs font-bold text-blue-700">{rows.length} {rows.length === 1 ? 'resource' : 'resources'}</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-left">
          <thead>
            <tr className="border-b border-slate-200 bg-white">
              <th className="px-5 py-3 text-[10px] font-bold uppercase tracking-wider text-slate-500 sm:px-6">Resource</th>
              <th className="px-5 py-3 text-[10px] font-bold uppercase tracking-wider text-slate-500 sm:px-6">Current availability</th>
              <th className="px-5 py-3 text-[10px] font-bold uppercase tracking-wider text-slate-500 sm:px-6">Configured status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(row => <tr key={row.id} className="border-b border-slate-100 last:border-0 transition-colors hover:bg-slate-50/60">
              <td className="px-5 py-4 sm:px-6">
                <p className="text-sm font-bold text-slate-900">{row.name}</p>
                <p className="mt-1 font-mono text-xs text-slate-500">{row.id}</p>
              </td>
              <td className="px-5 py-4 sm:px-6">
                <span className="inline-flex rounded-full bg-blue-50 px-2.5 py-1 text-xs font-bold text-blue-700">{row.current || 'Status missing from server response'}</span>
              </td>
              <td className="px-5 py-4 sm:px-6">
                <span className="inline-flex rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">{row.base}</span>
              </td>
            </tr>)}
            {!rows.length && <tr><td colSpan={3} className="px-6 py-12 text-center">
              <Package size={24} className="mx-auto mb-3 text-slate-400" aria-hidden="true" />
              <p className="font-bold text-slate-800">No resources in this pool</p>
              <p className="mt-1 text-sm text-slate-500">This pool does not currently have any resources to display.</p>
            </td></tr>}
          </tbody>
        </table>
      </div>
    </section>}

    {kind === 'renewable' && renewable && !loading && !error && <div className="flex flex-wrap gap-x-6 gap-y-2 text-xs text-slate-500">
      {renewable.department && <span className="inline-flex items-center gap-1.5"><Building2 size={14} aria-hidden="true" />{renewable.department}</span>}
      {renewable.location && <span className="inline-flex items-center gap-1.5"><MapPin size={14} aria-hidden="true" />{renewable.location}</span>}
      {Number.isFinite(renewable.utilization_rate) && <span>Utilization: <strong className="text-slate-700">{Math.round(renewable.utilization_rate * 100)}%</strong></span>}
    </div>}
  </div>;
}
