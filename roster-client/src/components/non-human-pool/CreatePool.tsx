import { useState, type FormEvent } from 'react';
import { ArrowLeft } from 'lucide-react';
import { useAppStore } from '../../context/AppStoreContext';
import { buildWeeklyTemplate, isValidUnitCount, MAX_NEW_UNITS, RESOURCE_TYPES, unitIds, weekDraftFrom } from '../../lib/nonHumanPools';
import { createRenewablePool, type RenewableResourceType } from '../../services/api-resource-status';
import CatalogSelect from '../ui/CatalogSelect';
import { WeeklyHoursEditor } from './WeeklyHoursEditor';

type Props = {
  /** Unit IDs already in use, or null while they are unknown. */
  existingUnitIds: string[] | null;
  loadError: string;
  onRetry: () => void;
  onCancel: () => void;
  onCreated: (poolId: string) => void;
};

const inputClass = 'mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-normal';
const labelClass = 'block text-sm font-bold text-slate-700';

export function CreatePool({ existingUnitIds, loadError, onRetry, onCancel, onCreated }: Props) {
  const { activeOrgId, store, pushToast } = useAppStore();
  const [name, setName] = useState('');
  const [type, setType] = useState<RenewableResourceType>('BED');
  const [count, setCount] = useState('1');
  const [prefix, setPrefix] = useState('');
  const [department, setDepartment] = useState('');
  const [location, setLocation] = useState('');
  const [notes, setNotes] = useState('');
  const [hours, setHours] = useState(() => weekDraftFrom());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const departments = [...new Set(store.settings.catalogs.departments.map(item => item.name.trim()).filter(Boolean))];
  const unitCount = Number(count);
  const newUnits = isValidUnitCount(unitCount) ? unitIds(prefix.trim() || type, unitCount) : [];
  // Unit IDs are unique, and the server keeps the new pool even when creating its units fails.
  const taken = new Set(existingUnitIds);
  const duplicate = newUnits.find(id => taken.has(id));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving || !existingUnitIds || !newUnits.length || duplicate) return;
    setError('');
    if (!name.trim()) { setError('Enter a pool name.'); return; }
    setSaving(true);
    try {
      const template = buildWeeklyTemplate(hours);
      const pool = await createRenewablePool({
        organization_id: activeOrgId,
        pool_name: name.trim(),
        resource_type: type,
        department: department || undefined,
        location: location.trim() || undefined,
        total_capacity: unitCount,
        unit_prefix: prefix.trim() || undefined,
        weekly_template: Object.keys(template).length ? template : undefined,
        metadata: notes.trim() ? { notes: notes.trim() } : undefined,
      });
      pushToast('Pool created.');
      onCreated(pool.pool_id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to create the pool');
      setSaving(false);
    }
  };

  return <form onSubmit={submit} className="mx-auto max-w-4xl space-y-6">
    <header>
      <button type="button" onClick={onCancel} className="mb-3 flex items-center gap-1 text-sm font-bold text-blue-700 hover:underline"><ArrowLeft size={16} />Non-human pools</button>
      <h1 className="text-3xl font-extrabold text-slate-900">Create non-human pool</h1>
      <p className="mt-1 text-sm text-slate-500">Group interchangeable units, such as ICU beds or ventilators, into one pool.</p>
    </header>

    <section className="grid gap-5 rounded-2xl border border-slate-200 bg-white p-6 md:grid-cols-2">
      <label className={`${labelClass} md:col-span-2`}>Pool name<input required value={name} onChange={event => setName(event.target.value)} placeholder="e.g. ICU Bed Pool" className={inputClass} /></label>
      <div><label htmlFor="non-human-type" className={labelClass}>Resource type</label>
        <CatalogSelect id="non-human-type" className="mt-1" value={type} onChange={value => setType(value as RenewableResourceType)} options={RESOURCE_TYPES} /></div>
      <div><label htmlFor="non-human-department" className={labelClass}>Department (optional)</label>
        <CatalogSelect id="non-human-department" className="mt-1" value={department} onChange={setDepartment} options={departments.map(value => ({ value, label: value }))} placeholder="No department" emptyLabel="No departments configured" allowClear clearLabel="No department" /></div>
      <label className={labelClass}>Number of units<input required type="number" min={1} max={MAX_NEW_UNITS} step={1} value={count} onChange={event => setCount(event.target.value)} className={inputClass} /></label>
      <label className={labelClass}>Unit prefix (optional)<input value={prefix} onChange={event => setPrefix(event.target.value)} placeholder={type} className={inputClass} /></label>
      <div className="text-sm md:col-span-2" aria-live="polite">
        {duplicate ? <p className="font-semibold text-red-700">Unit {duplicate} already exists. Enter a different unit prefix.</p>
          : newUnits.length ? <p className="text-slate-500">Units will be named {newUnits.length === 1 ? newUnits[0] : `${newUnits[0]} to ${newUnits[newUnits.length - 1]}`}.</p>
            : <p className="text-slate-500">Enter a whole number of units from 1 to {MAX_NEW_UNITS}.</p>}
      </div>
      <label className={`${labelClass} md:col-span-2`}>Location (optional)<input value={location} onChange={event => setLocation(event.target.value)} placeholder="e.g. Building A, floor 3" className={inputClass} /></label>
      <label className={`${labelClass} md:col-span-2`}>Notes (optional)<textarea rows={3} value={notes} onChange={event => setNotes(event.target.value)} className={inputClass} /></label>
    </section>

    <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6">
      <div><h2 className="text-lg font-bold text-slate-900">Weekly availability</h2><p className="text-sm text-slate-500">Planning treats closed days as unavailable. You can change this later.</p></div>
      <WeeklyHoursEditor value={hours} onChange={setHours} />
    </section>

    {!existingUnitIds && (loadError
      ? <p role="alert" className="text-sm text-red-700">Unable to check existing units: {loadError} <button type="button" className="font-bold underline" onClick={onRetry}>Try again</button></p>
      : <p role="status" className="text-sm text-slate-500">Checking existing units...</p>)}
    {error && <p role="alert" className="text-sm font-semibold text-red-700">{error}</p>}
    <div className="flex justify-end gap-3">
      <button type="button" onClick={onCancel} disabled={saving} className="rounded-lg bg-slate-100 px-5 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-200 disabled:opacity-50">Cancel</button>
      <button type="submit" disabled={saving || !existingUnitIds || !newUnits.length || Boolean(duplicate)} className="rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-bold text-white hover:bg-blue-800 disabled:opacity-50">{saving ? 'Creating...' : 'Create pool'}</button>
    </div>
  </form>;
}
