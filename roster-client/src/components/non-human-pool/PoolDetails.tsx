import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import { useAppStore } from '../../context/AppStoreContext';
import { buildWeeklyTemplate, isValidUnitCount, MAX_NEW_UNITS, nextUnitNumber, resourceTypeLabel, unitIds, weekDraftFrom } from '../../lib/nonHumanPools';
import { addRenewableUnits, getRenewablePoolDetail, updateRenewablePoolHours, type RenewablePoolDetail } from '../../services/api-resource-status';
import { UnitDrawer } from './UnitDrawer';
import { UNIT_STATUSES, unitStatusLabel, unitStatusStyle } from './unitStatus';
import { WeeklyHoursEditor } from './WeeklyHoursEditor';

type Props = {
  poolId: string;
  /** Unit IDs in every pool, so new units do not reuse one. */
  existingUnitIds: string[];
  onBack: () => void;
  onUnitsChanged: () => void;
};

const message = (reason: unknown) => reason instanceof Error ? reason.message : 'Unknown error';
const inputClass = 'mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-normal';

export function PoolDetails({ poolId, existingUnitIds, onBack, onUnitsChanged }: Props) {
  const { pushToast } = useAppStore();
  const [pool, setPool] = useState<RenewablePoolDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [hours, setHours] = useState(() => weekDraftFrom());
  const [hoursError, setHoursError] = useState('');
  const [savingHours, setSavingHours] = useState(false);
  const [prefix, setPrefix] = useState('');
  const [count, setCount] = useState('1');
  const [variant, setVariant] = useState('STANDARD');
  const [addError, setAddError] = useState('');
  const [adding, setAdding] = useState(false);
  const [unitId, setUnitId] = useState<string | null>(null);
  const request = useRef(0);
  const draftsLoaded = useRef(false);

  const load = useCallback(async () => {
    const current = ++request.current;
    setLoading(true); setError('');
    try {
      const detail = await getRenewablePoolDetail(poolId);
      if (!Array.isArray(detail?.units)) throw new Error('Invalid pool response');
      if (current !== request.current) return;
      setPool(detail);
      // Later refreshes keep unsaved edits.
      if (!draftsLoaded.current) {
        draftsLoaded.current = true;
        setHours(weekDraftFrom(detail.weekly_template));
        setPrefix(detail.metadata?.unit_prefix ?? detail.resource_type);
      }
    } catch (reason) {
      if (current === request.current) setError(message(reason));
    } finally {
      if (current === request.current) setLoading(false);
    }
  }, [poolId]);

  useEffect(() => {
    void load();
    return () => { request.current++; };
  }, [load]);

  const back = <button type="button" onClick={onBack} className="mb-3 flex items-center gap-1 text-sm font-bold text-blue-700 hover:underline"><ArrowLeft size={16} />Non-human pools</button>;
  const errorMessage = error && <p role="alert" className="text-sm text-red-700">Unable to load pool: {error} <button type="button" className="font-bold underline" onClick={() => void load()}>Try again</button></p>;
  if (!pool) return <div>{back}{errorMessage || <p role="status" className="text-sm text-slate-500">Loading pool...</p>}</div>;

  const unitCount = Number(count);
  const unitPrefix = prefix.trim();
  const newUnits = unitPrefix && isValidUnitCount(unitCount)
    ? unitIds(unitPrefix, unitCount, nextUnitNumber(unitPrefix, [...existingUnitIds, ...pool.units.map(unit => unit.unit_id)]))
    : [];
  const inUse = pool.units.filter(unit => unit.current_status === 'IN_USE').length;
  const selected = pool.units.find(unit => unit.unit_id === unitId);

  const addUnits = async (event: FormEvent) => {
    event.preventDefault();
    if (adding || !newUnits.length) return;
    setAdding(true); setAddError('');
    try {
      await addRenewableUnits(poolId, newUnits.map(unit_id => ({ unit_id, variant: variant.trim() || 'STANDARD' })));
      pushToast(`${newUnits.length} ${newUnits.length === 1 ? 'unit' : 'units'} added.`);
      onUnitsChanged();
      await load();
    } catch (reason) {
      setAddError(message(reason));
    } finally {
      setAdding(false);
    }
  };

  const saveHours = async () => {
    setSavingHours(true); setHoursError('');
    try {
      await updateRenewablePoolHours(poolId, buildWeeklyTemplate(hours));
      pushToast('Weekly availability saved.');
    } catch (reason) {
      setHoursError(message(reason));
    } finally {
      setSavingHours(false);
    }
  };

  return <div className="space-y-6">
    <header className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
      <div>{back}
        <h1 className="text-3xl font-extrabold text-slate-900">{pool.pool_name}</h1>
        <p className="mt-1 text-sm text-slate-500">{[resourceTypeLabel(pool.resource_type), pool.department, pool.location, pool.pool_id].filter(Boolean).join(' · ')}</p>
        {pool.metadata?.notes && <p className="mt-2 max-w-2xl whitespace-pre-wrap text-sm text-slate-600">{pool.metadata.notes}</p>}
      </div>
      <dl className="flex gap-8 md:text-right">
        <div><dt className="text-xs font-bold text-slate-500">Units in use</dt><dd className="text-3xl font-extrabold text-blue-700">{inUse}<span className="text-lg text-slate-400"> / {pool.units.length}</span></dd></div>
        <div><dt className="text-xs font-bold text-slate-500">Utilization</dt><dd className="text-3xl font-extrabold text-teal-700">{pool.units.length ? Math.round((inUse / pool.units.length) * 100) : 0}%</dd></div>
      </dl>
    </header>
    {errorMessage}

    <div className="grid items-start gap-6 lg:grid-cols-3">
      <section className="rounded-2xl border border-slate-200 bg-white p-6 lg:col-span-2">
        <div className="mb-4 flex items-start justify-between gap-4">
          <div><h2 className="text-lg font-bold text-slate-900">Units</h2><p className="text-sm text-slate-500">Select a unit to change its status or block times.</p></div>
          <button type="button" disabled={loading} onClick={() => void load()} className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-bold disabled:opacity-50"><RefreshCw size={14} className={loading ? 'animate-spin' : ''} />Refresh</button>
        </div>
        <ul className="mb-4 flex flex-wrap gap-4 text-xs font-semibold text-slate-600">
          {UNIT_STATUSES.map(status => <li key={status} className="flex items-center gap-1.5"><span className={`h-3 w-3 rounded-full ${unitStatusStyle(status).dot}`} />{unitStatusLabel(status)}</li>)}
        </ul>
        {pool.units.length ? <div className="grid grid-cols-[repeat(auto-fill,minmax(7rem,1fr))] gap-3">
          {pool.units.map(unit => <button key={unit.unit_id} type="button" onClick={() => setUnitId(unit.unit_id)}
            className={`flex flex-col rounded-lg border-b-4 p-3 text-left shadow-sm ring-1 ring-slate-200 hover:ring-blue-700 ${unitStatusStyle(unit.current_status).tile}`}>
            <span className="block break-words text-sm font-bold text-slate-900">{unit.unit_id}</span>
            <span className="block text-xs text-slate-600">{unitStatusLabel(unit.current_status)}</span>
            {unit.block_bookings.length > 0 && <span className="block text-xs text-slate-500">{unit.block_bookings.length} {unit.block_bookings.length === 1 ? 'block' : 'blocks'} set</span>}
          </button>)}
        </div> : <p className="text-sm text-slate-500">No units in this pool.</p>}
      </section>

      <form onSubmit={addUnits} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6">
        <h2 className="text-lg font-bold text-slate-900">Add units</h2>
        <label className="block text-sm font-bold text-slate-700">Prefix<input required value={prefix} onChange={event => setPrefix(event.target.value)} className={inputClass} /></label>
        <label className="block text-sm font-bold text-slate-700">Number of units<input required type="number" min={1} max={MAX_NEW_UNITS} step={1} value={count} onChange={event => setCount(event.target.value)} className={inputClass} /></label>
        <label className="block text-sm font-bold text-slate-700">Variant<input value={variant} onChange={event => setVariant(event.target.value)} placeholder="STANDARD" className={inputClass} /></label>
        {newUnits.length > 0 && <p className="text-sm text-slate-500">Adds {newUnits.length === 1 ? newUnits[0] : `${newUnits[0]} to ${newUnits[newUnits.length - 1]}`}.</p>}
        {addError && <p role="alert" className="text-sm font-semibold text-red-700">{addError}</p>}
        <button type="submit" disabled={adding || loading || !newUnits.length} className="w-full rounded-lg bg-blue-700 py-2.5 text-sm font-bold text-white hover:bg-blue-800 disabled:opacity-50">{adding ? 'Adding...' : 'Add units'}</button>
      </form>
    </div>

    <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6">
      <div><h2 className="text-lg font-bold text-slate-900">Weekly availability</h2><p className="text-sm text-slate-500">Applies to every unit in this pool. Planning treats closed days as unavailable.</p></div>
      <WeeklyHoursEditor value={hours} onChange={setHours} />
      {hoursError && <p role="alert" className="text-sm font-semibold text-red-700">{hoursError}</p>}
      <div className="flex justify-end"><button type="button" onClick={() => void saveHours()} disabled={savingHours} className="rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-bold text-white hover:bg-blue-800 disabled:opacity-50">{savingHours ? 'Saving...' : 'Save weekly availability'}</button></div>
    </section>

    {selected && <UnitDrawer key={selected.unit_id} unit={selected} onClose={() => setUnitId(null)} onSaved={() => { setUnitId(null); pushToast(`Unit ${selected.unit_id} updated.`); void load(); }} />}
  </div>;
}
