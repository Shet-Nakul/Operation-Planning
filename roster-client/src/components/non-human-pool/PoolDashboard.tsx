import { useState } from 'react';
import { AlertTriangle, Armchair, Bed, DoorOpen, MapPin, Microscope, Package, PlusCircle, Search, Truck } from 'lucide-react';
import { HIGH_DEMAND_RATE, RESOURCE_TYPES, resourceTypeLabel, summarizePools } from '../../lib/nonHumanPools';
import type { RenewablePool } from '../../services/api-resource-status';

type Props = {
  pools: RenewablePool[] | null;
  error: string;
  onRetry: () => void;
  onCreate: () => void;
  onSelect: (poolId: string) => void;
};

const ICONS: Record<string, typeof Package> = { BED: Bed, ROOM: DoorOpen, EQUIPMENT: Armchair, DEVICE: Microscope, VEHICLE: Truck };

function StatusBadge({ pool }: { pool: RenewablePool }) {
  const highDemand = pool.status === 'OPERATIONAL' && pool.utilization_rate >= HIGH_DEMAND_RATE;
  const color = highDemand ? 'bg-red-100 text-red-700'
    : pool.status === 'OPERATIONAL' ? 'bg-teal-100 text-teal-700'
      : pool.status === 'MAINTENANCE' ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-600';
  return <span className={`rounded px-2 py-1 text-[10px] font-bold uppercase ${color}`}>{highDemand ? 'High demand' : pool.status}</span>;
}

export function PoolDashboard({ pools, error, onRetry, onCreate, onSelect }: Props) {
  const [type, setType] = useState('');
  const [search, setSearch] = useState('');
  const all = pools ?? [];
  const summary = summarizePools(all);
  const query = search.trim().toLowerCase();
  const visible = all.filter(pool => (!type || pool.resource_type === type)
    && [pool.pool_name, pool.pool_id, pool.department, pool.location].some(value => value?.toLowerCase().includes(query)));

  return <div className="space-y-8">
    <header className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
      <div><h1 className="text-3xl font-extrabold text-slate-900">Non-human pools</h1><p className="mt-1 text-sm text-slate-500">Beds, rooms, equipment, devices and vehicles available to your hospital.</p></div>
      <button type="button" onClick={onCreate} className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-primary px-6 py-3 text-sm font-bold text-on-primary hover:opacity-90"><PlusCircle size={18} />Create new pool</button>
    </header>

    {error && <p role="alert" className="text-sm text-red-700">Unable to load pools: {error} <button type="button" className="font-bold underline" onClick={onRetry}>Try again</button></p>}
    {!pools && !error && <p role="status" className="text-sm text-slate-500">Loading pools...</p>}

    {pools && <>
      <section aria-label="Pool summary" className="grid gap-6 lg:grid-cols-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-6 lg:col-span-2">
          <p className="text-xs font-bold uppercase tracking-wider text-slate-500">Units in use</p>
          <p className="mt-2 text-5xl font-extrabold text-slate-900">{summary.utilization}<span className="text-2xl text-slate-400">%</span></p>
          <dl className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {([['Total units', summary.units], ['Available', summary.available], ['In use', summary.inUse], ['Maintenance', summary.maintenance]] as const).map(([label, count]) =>
              <div key={label} className="rounded-lg bg-slate-50 px-4 py-2"><dt className="text-xs font-bold text-slate-500">{label}</dt><dd className="text-xl font-bold text-blue-700">{count}</dd></div>)}
          </dl>
        </div>
        <div className="flex flex-col rounded-2xl bg-blue-700 p-6 text-white">
          <AlertTriangle size={28} aria-hidden="true" />
          <p className="mt-auto pt-6 text-3xl font-bold">{summary.highDemand.length} high demand</p>
          <p className="mt-1 text-sm text-blue-100">{summary.highDemand.length
            ? `At least 90% in use: ${summary.highDemand.map(pool => pool.pool_name).join(', ')}`
            : 'No pool has 90% or more of its capacity in use.'}</p>
        </div>
      </section>

      <section className="space-y-4">
        <div className="flex flex-col justify-between gap-3 lg:flex-row lg:items-center">
          <div role="group" aria-label="Filter by resource type" className="flex flex-wrap gap-2">
            {[{ value: '', label: 'All' }, ...RESOURCE_TYPES].map(option => <button key={option.value} type="button" aria-pressed={type === option.value} onClick={() => setType(option.value)}
              className={`rounded-full border px-4 py-1.5 text-sm font-bold ${type === option.value ? 'border-blue-700 bg-blue-700 text-white' : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'}`}>
              {option.label} ({option.value ? all.filter(pool => pool.resource_type === option.value).length : all.length})
            </button>)}
          </div>
          <label className="relative"><span className="sr-only">Search pools</span><Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Name, ID, department..." className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm lg:w-64" /></label>
        </div>
        {visible.length ? <div className="grid gap-6 sm:grid-cols-2 xl:grid-cols-3">
          {visible.map(pool => {
            const Icon = ICONS[pool.resource_type] ?? Package;
            return <button key={pool.pool_id} type="button" onClick={() => onSelect(pool.pool_id)} className="flex flex-col rounded-2xl border border-slate-200 bg-white p-6 text-left transition-shadow hover:border-blue-700 hover:shadow-lg">
              <span className="mb-4 flex items-start justify-between"><span className="rounded-xl bg-blue-50 p-3 text-blue-700"><Icon size={24} aria-hidden="true" /></span><StatusBadge pool={pool} /></span>
              <span className="block text-lg font-bold text-slate-900">{pool.pool_name}</span>
              <span className="block text-sm text-slate-500">{[resourceTypeLabel(pool.resource_type), pool.department].filter(Boolean).join(' · ')}</span>
              {pool.location && <span className="mt-1 flex items-center gap-1 text-sm text-slate-500"><MapPin size={14} aria-hidden="true" />{pool.location}</span>}
              <span className="mt-auto flex items-end gap-2 pt-4"><span className="text-3xl font-extrabold text-slate-900">{pool.unit_count}</span><span className="mb-1 text-sm text-slate-500">{pool.unit_count === 1 ? 'unit' : 'units'}, {pool.available} available</span></span>
            </button>;
          })}
        </div> : <p className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-500">{all.length ? 'No pools match these filters.' : 'No pools yet. Create your first non-human pool.'}</p>}
      </section>
    </>}
  </div>;
}
