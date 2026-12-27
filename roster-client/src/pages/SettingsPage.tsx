import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { CalendarDays, Pencil, Plus, RotateCcw, Save, Settings, ShieldAlert, Trash2, X } from 'lucide-react';
import { useAppStore } from '../context/AppStoreContext';
import { apiFetch, createForbiddenPatternRecord, getContracts, getForbiddenPatternRecords, getOrgGlobalSettings, updateForbiddenPatternRecord, upsertOrgGlobalSettings, type ServerContract, type ServerForbiddenPatternRecord } from '../lib/api';
import { ApiError } from '../services/api-core';
import { DEFAULT_FORBIDDEN_PATTERNS } from '../types/settings';
import { toSolverForbiddenPatterns } from '../lib/forbiddenPatterns';
import { useConfirm } from '../components/ui/ConfirmDialog';
import CatalogSelect from '../components/ui/CatalogSelect';
import { contractUsageByKey, deriveLeaveEntitlementKey, deriveYearlyLeaveEntitlementKey, entitlementPeriodOf, entitlementUnit, unlinkedContractLeaveKeys, withEntitlementPeriod, type EntitlementPeriod } from '../lib/leaveEntitlements';

type Catalog = 'shift' | 'leave_types' | 'departments' | 'wards' | 'skills' | 'specializations' | 'roles';
type CatalogRow = { id: number; name: string; alias?: string; start_time?: string; end_time?: string; description?: string | null; status?: string | null; entitlement_key?: string | null; effective_from?: string | null };
const catalogs: { value: Catalog; label: string; singular: string; description: string }[] = [
  { value: 'roles', label: 'Roles', singular: 'Role', description: 'Role labels used across staff rostering.' },
  { value: 'specializations', label: 'Specializations', singular: 'Specialization', description: 'Clinical specialties attached to staff.' },
  { value: 'skills', label: 'Skills', singular: 'Skill', description: 'Capabilities and competencies available for assignments.' },
  { value: 'departments', label: 'Departments', singular: 'Department', description: 'Operational departments used by planning and reporting.' },
  { value: 'wards', label: 'Wards', singular: 'Ward', description: 'Wards staff can be assigned to, independent of departments and pools.' },
  { value: 'leave_types', label: 'Leave Types', singular: 'Leave Type', description: 'Leave categories available for staff requests.' },
  { value: 'shift', label: 'Shifts', singular: 'Shift', description: 'Named shift templates with hours and short codes.' },
];
const empty = { name: '', alias: '', start_time: '', end_time: '', description: '', status: 'ACTIVE', entitlement_key: '', entitlement_period: 'yearly' as EntitlementPeriod, entitlement_source: 'new' as 'new' | 'existing', existing_key: '', effective_from: '' };
// "existing" links to a key already on contracts. Otherwise new leave types derive their key from the name,
// and existing ones keep their key and only swap the period prefix.
function leaveTypeKeyFor(form: typeof empty, editing: boolean): string | null {
  if (form.entitlement_source === 'existing') return form.existing_key || null;
  return editing && form.entitlement_key
    ? withEntitlementPeriod(form.entitlement_key, form.entitlement_period)
    : deriveLeaveEntitlementKey(form.name, form.entitlement_period);
}
const fieldLabel = 'flex flex-col gap-1.5 text-xs font-bold text-slate-700';
const input = 'w-full min-w-0 min-h-12 rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-semibold text-slate-900 shadow-xs outline-none transition hover:border-slate-400 focus:border-primary focus:ring-4 focus:ring-primary/10';
const select = '[&>button]:rounded-xl [&>button]:border [&>button]:border-solid [&>button]:border-slate-300 [&>button]:bg-white [&>button]:text-sm [&>button]:shadow-xs [&>button:hover]:border-slate-400 [&>button:focus]:border-primary';
const choiceCard = 'flex cursor-pointer items-center gap-3 rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-semibold text-slate-800 transition hover:border-slate-400 has-checked:border-primary has-checked:bg-primary/5 has-checked:text-primary has-focus-visible:ring-4 has-focus-visible:ring-primary/10';
const fieldHint = 'block text-xs font-medium text-slate-600';

function CatalogFormDialog({ title, description, editing, onClose, children }: { title: string; description: string; editing: boolean; onClose: () => void; children: ReactNode }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  // Closing in a layout cleanup, while the dialog is still attached, returns focus to the button that opened it.
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    dialog.querySelector<HTMLInputElement>('form input')?.focus();
    return () => dialog.close();
  }, []);
  return <dialog ref={dialogRef} aria-labelledby="catalog-form-title" onCancel={event => { event.preventDefault(); onClose(); }}
    className="m-auto w-[92vw] max-w-xl rounded-2xl border border-slate-200 bg-white shadow-2xl backdrop:bg-black/50">
    <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-5">
      <div className="flex min-w-0 items-center gap-4"><span aria-hidden="true" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-700">{editing ? <Pencil size={20} /> : <Plus size={20} />}</span><div className="min-w-0"><h2 id="catalog-form-title" className="text-lg font-bold text-slate-900">{title}</h2><p className="mt-0.5 text-sm text-slate-600">{description}</p></div></div>
      <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 hover:text-slate-900"><X size={18} /></button>
    </div>
    {children}
  </dialog>;
}

export default function SettingsPage() {
  const { activeOrgId, pushToast, refreshSettings } = useAppStore();
  const [catalog, setCatalog] = useState<Catalog>('shift');
  const [section, setSection] = useState<'catalogs' | 'patterns' | 'horizon'>('catalogs');
  const [rows, setRows] = useState<CatalogRow[]>([]);
  const [form, setForm] = useState(empty);
  const [editId, setEditId] = useState<number | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [rulesError, setRulesError] = useState('');
  const [rulesLoaded, setRulesLoaded] = useState(false);
  const [horizon, setHorizon] = useState<number | ''>('');
  const [patternRecord, setPatternRecord] = useState<ServerForbiddenPatternRecord | null>(null);
  const [patterns, setPatterns] = useState<Record<string, unknown>[]>([]);
  const catalogSequence = useRef(0);
  const [confirm, confirmDialog] = useConfirm();

  const loadCatalog = useCallback(async () => {
    const sequence = ++catalogSequence.current;
    setLoading(true); setError('');
    try {
      const result = await apiFetch<CatalogRow[]>(`/api/catalogs/${catalog}?orgId=${activeOrgId}`);
      if (!Array.isArray(result)) throw new Error('Invalid catalog response');
      if (sequence === catalogSequence.current) setRows(result);
    } catch (reason) {
      if (sequence === catalogSequence.current) { setRows([]); setError(reason instanceof Error ? reason.message : 'Unable to load catalog'); }
    } finally { if (sequence === catalogSequence.current) setLoading(false); }
  }, [catalog, activeOrgId]);
  useEffect(() => { void loadCatalog(); return () => { catalogSequence.current += 1; }; }, [loadCatalog]);
  const [contracts, setContracts] = useState<ServerContract[]>([]);
  const [contractsError, setContractsError] = useState('');
  useEffect(() => {
    if (catalog !== 'leave_types') return;
    let cancelled = false;
    setContractsError('');
    getContracts({ orgId: activeOrgId })
      .then(result => { if (!cancelled) setContracts(Array.isArray(result) ? result : []); })
      .catch(reason => { if (!cancelled) { setContracts([]); setContractsError(reason instanceof Error ? reason.message : 'Unable to load contracts'); } });
    return () => { cancelled = true; };
  }, [catalog, activeOrgId]);
  useEffect(() => {
    let cancelled = false;
    setRulesLoaded(false);
    setRulesError('');
    Promise.allSettled([getOrgGlobalSettings(activeOrgId), getForbiddenPatternRecords({ orgId: activeOrgId })])
      .then(([settings, records]) => {
        if (cancelled) return;
        const failures: string[] = [];
        if (settings.status === 'fulfilled') setHorizon(settings.value.roster_planning_horizon);
        else failures.push(`horizon: ${settings.reason instanceof Error ? settings.reason.message : 'Unknown error'}`);
        if (records.status === 'fulfilled') {
          const record = records.value.find(item => item.scope?.toUpperCase() === 'GLOBAL') ?? null;
          if (record && !Array.isArray(record.forbidden_patterns)) failures.push('shift rules: invalid response');
          else {
            setPatternRecord(record);
            setPatterns(record?.forbidden_patterns ?? []);
            setRulesLoaded(true);
          }
        } else failures.push(`shift rules: ${records.reason instanceof Error ? records.reason.message : 'Unknown error'}`);
        if (failures.length) setRulesError(`Unable to load ${failures.join('; ')}`);
      });
    return () => { cancelled = true; };
  }, [activeOrgId]);

  const openCreate = () => { setEditId(null); setForm(empty); setFormError(''); setFormOpen(true); };
  const openEdit = (row: CatalogRow) => {
    setEditId(row.id);
    setForm({
      name: row.name, alias: row.alias || '', start_time: row.start_time || '', end_time: row.end_time || '',
      description: row.description || '', status: (row.status || 'ACTIVE').toUpperCase(),
      entitlement_key: row.entitlement_key || '', entitlement_period: entitlementPeriodOf(row.entitlement_key) ?? 'yearly',
      entitlement_source: 'new', existing_key: '',
      effective_from: row.effective_from ? String(row.effective_from).slice(0, 10) : '',
    });
    setFormError('');
    setFormOpen(true);
  };
  const closeForm = () => { if (!busy) setFormOpen(false); };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!form.name.trim() || (catalog === 'shift' && (!form.alias.trim() || !form.start_time || !form.end_time))) return;
    const leaveTypeKey = catalog === 'leave_types' ? leaveTypeKeyFor(form, editId !== null) : null;
    if (catalog === 'leave_types' && !leaveTypeKey) {
      setFormError(form.entitlement_source === 'existing'
        ? 'Select the contract entitlement to link this leave type to.'
        : 'The name must contain letters or digits so an entitlement key can be generated.');
      return;
    }
    setBusy(true); setFormError('');
    try {
      const body = catalog === 'shift'
        ? { name: form.name.trim(), alias: form.alias.trim(), start_time: form.start_time, end_time: form.end_time, description: form.description }
        : catalog === 'leave_types'
          ? {
              name: form.name.trim(),
              description: form.description,
              ...(editId === null || leaveTypeKey !== form.entitlement_key ? { entitlement_key: leaveTypeKey! } : {}),
              ...(form.effective_from ? { effective_from: form.effective_from } : {}),
            }
          : { name: form.name.trim(), ...(catalog !== 'roles' ? { description: form.description } : {}) };
      await apiFetch(`/api/catalogs/${catalog}${editId === null ? '' : `/${editId}`}`, {
        method: editId === null ? 'POST' : 'PUT',
        body: JSON.stringify(editId === null ? { ...body, organization_id: activeOrgId } : { ...body, status: form.status }),
      });
      setFormOpen(false); await loadCatalog(); refreshSettings(); pushToast('Catalog saved.');
    } catch (reason) { setFormError(reason instanceof Error ? reason.message : 'Unable to save catalog'); }
    finally { setBusy(false); }
  };
  const remove = async (row: CatalogRow) => {
    if (!await confirm({ title: 'Delete catalog entry?', message: <>Delete <span className="font-semibold">{row.name}</span>? This cannot be undone.</>, confirmLabel: 'Delete', tone: 'danger' })) return;
    setBusy(true); setError('');
    try { await apiFetch(`/api/catalogs/${catalog}/${row.id}`, { method: 'DELETE' }); await loadCatalog(); refreshSettings(); pushToast('Catalog entry deleted.'); }
    catch (reason) {
      const message = reason instanceof Error ? reason.message : 'Unable to delete catalog entry';
      setError(catalog === 'wards' && reason instanceof ApiError && reason.status === 409
        ? `${message} Remove the ward from staff and pools, or set it inactive instead.`
        : message);
    }
    finally { setBusy(false); }
  };
  const saveHorizon = async () => {
    if (typeof horizon !== 'number' || !Number.isInteger(horizon) || horizon < 1) { setError('Roster horizon must be a positive whole number.'); return; }
    setBusy(true); setError('');
    try { await upsertOrgGlobalSettings({ organization_id: activeOrgId, roster_planning_horizon: horizon }); refreshSettings(); pushToast('Roster horizon saved.'); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Unable to save roster horizon'); }
    finally { setBusy(false); }
  };
  const savePatterns = async (next: Record<string, unknown>[]) => {
    setBusy(true); setError('');
    try {
      const saved = patternRecord
        ? await updateForbiddenPatternRecord(patternRecord.id, { forbidden_patterns: next })
        : await createForbiddenPatternRecord({ organization_id: activeOrgId, scope: 'GLOBAL', applies_to: 'ALL_CONTRACT_TYPES', forbidden_patterns: next, metadata: {} });
      setPatternRecord(saved); setPatterns(Array.isArray(saved.forbidden_patterns) ? saved.forbidden_patterns : []); refreshSettings(); pushToast('Shift rules saved.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Unable to save shift rules'); }
    finally { setBusy(false); }
  };
  const sections = [
    { id: 'catalogs' as const, label: 'Catalogs', description: 'Master data and reusable planning lists.', icon: Settings },
    { id: 'patterns' as const, label: 'Forbidden Patterns', description: 'Safety rules for disallowed shift combinations.', icon: ShieldAlert },
    { id: 'horizon' as const, label: 'Roster Planning', description: 'Organization-wide rostering defaults.', icon: CalendarDays },
  ];
  const currentCatalog = catalogs.find(item => item.value === catalog)!;
  const contractUsage = contractUsageByKey(contracts);
  const enabledPatternCount = patterns.filter(pattern => Boolean(pattern.active ?? pattern.enabled ?? true)).length;
  const catalogForm = () => {
    const editing = editId !== null;
    const generatedLeaveKey = leaveTypeKeyFor(form, editing);
    const linkableKeys = unlinkedContractLeaveKeys(contracts, rows);
    const setSource = (source: 'new' | 'existing') => setForm({ ...form, entitlement_source: source, existing_key: '' });
    const optional = <span className="font-normal text-slate-500">(optional)</span>;
    const required = <span className="text-rose-600">*</span>;
    return <form onSubmit={save}>
      <div className="grid grid-cols-1 gap-5 p-6 sm:grid-cols-2">
        {formError && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700 sm:col-span-2">{formError}</p>}
        <label className={`${fieldLabel} ${catalog === 'shift' ? '' : 'sm:col-span-2'}`}><span>Name {required}</span><input required className={input} value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} /></label>
        {catalog === 'shift' && <>
          <label className={fieldLabel}><span>Short code {required}</span><input required className={input} value={form.alias} onChange={event => setForm({ ...form, alias: event.target.value })} /></label>
          <label className={fieldLabel}><span>Start {required}</span><input required type="time" className={input} value={form.start_time} onChange={event => setForm({ ...form, start_time: event.target.value })} /></label>
          <label className={fieldLabel}><span>End {required}</span><input required type="time" className={input} value={form.end_time} onChange={event => setForm({ ...form, end_time: event.target.value })} /></label>
        </>}
        {catalog === 'leave_types' && <>
          <fieldset className="space-y-2 sm:col-span-2">
            <legend className="text-xs font-bold text-slate-700">Entitlement</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className={choiceCard}><input type="radio" name="entitlement-source" className="h-4 w-4 shrink-0 accent-primary" checked={form.entitlement_source === 'new'} onChange={() => setSource('new')} />{editing ? 'Keep this leave type\u2019s entitlement' : 'New entitlement'}</label>
              <label className={choiceCard}><input type="radio" name="entitlement-source" className="h-4 w-4 shrink-0 accent-primary" checked={form.entitlement_source === 'existing'} onChange={() => setSource('existing')} />Link to existing contract entitlement</label>
            </div>
          </fieldset>
          {form.entitlement_source === 'new'
            ? <label className={fieldLabel}><span>Entitlement period</span><CatalogSelect className={select} value={form.entitlement_period} onChange={value => setForm({ ...form, entitlement_period: value as EntitlementPeriod })} options={[{ value: 'yearly', label: 'Yearly' }, { value: 'monthly', label: 'Monthly' }]} /><span className={fieldHint}>Entitlement key: <span className="font-mono text-slate-800 break-all">{generatedLeaveKey || 'Enter a name to generate a key'}</span>{editing && <span className="block">The key stays the same when you rename this leave type.</span>}</span></label>
            : <label className={fieldLabel}><span>Contract entitlement {required}</span><CatalogSelect className={select} value={form.existing_key} onChange={value => setForm({ ...form, existing_key: value })} options={[
              { value: '', label: linkableKeys.length ? 'Select an entitlement...' : 'No unlinked contract entitlements' },
              ...linkableKeys.map(item => ({ value: item.key, label: `${item.key} (${entitlementUnit(item.key)}, ${item.contracts} contract${item.contracts === 1 ? '' : 's'})` })),
            ]} /><span className={fieldHint}>Requests for this leave type will deduct from the balance staff already hold under this key.{contractsError && <span className="block text-red-700">Unable to load contracts: {contractsError}</span>}</span></label>}
          <label className={fieldLabel}><span>Effective from</span><input type="date" className={input} value={form.effective_from} onChange={event => setForm({ ...form, effective_from: event.target.value })} /></label>
        </>}
        {editing && <label className={`${fieldLabel} sm:col-span-2`}><span>Status</span><CatalogSelect className={select} value={form.status} onChange={value => setForm({ ...form, status: value })} options={[{ value: 'ACTIVE', label: 'Active' }, { value: 'INACTIVE', label: 'Inactive' }]} /></label>}
        {catalog !== 'roles' && <label className={`${fieldLabel} sm:col-span-2`}><span>Description {optional}</span><textarea rows={3} className={`${input} resize-none`} value={form.description} onChange={event => setForm({ ...form, description: event.target.value })} /></label>}
      </div>
      <div className="flex justify-end gap-3 border-t border-slate-200 bg-white px-6 py-4">
        <button type="button" disabled={busy} onClick={closeForm} className="rounded-xl bg-slate-200 px-5 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-300 disabled:opacity-60">Cancel</button>
        <button disabled={busy} className="inline-flex items-center justify-center gap-2 rounded-xl bg-primary px-5 py-2.5 text-sm font-bold text-on-primary hover:opacity-90 disabled:opacity-60">{editing ? <Save size={16} /> : <Plus size={16} />}{busy ? 'Saving…' : editing ? 'Save changes' : `Add ${currentCatalog.singular.toLowerCase()}`}</button>
      </div>
    </form>;
  };
  return <div className="max-w-7xl mx-auto space-y-6">
    <header className="rounded-[2rem] border border-slate-200 bg-white shadow-sm p-6 lg:p-8">
      <div className="flex items-center gap-2 text-slate-400 text-xs font-bold uppercase tracking-widest mb-3"><Settings size={14} />System Administration</div>
      <h1 className="text-3xl lg:text-4xl font-black text-slate-900 tracking-tight">Rostering Settings</h1>
      <p className="text-slate-500 mt-3 font-medium">Manage staff catalogs, shift rules and rostering defaults.</p>
      <div className="mt-8 grid gap-3 md:grid-cols-3">
        <div className="rounded-[1.5rem] border border-slate-200 bg-slate-50 px-5 py-4"><p className="text-[11px] font-black uppercase tracking-widest text-slate-400">Catalog Groups</p><p className="mt-2 text-2xl font-black text-slate-900">{catalogs.length}</p><p className="mt-1 text-sm font-medium text-slate-500">Staff and scheduling catalogs</p></div>
        <div className="rounded-[1.5rem] border border-slate-200 bg-slate-50 px-5 py-4"><p className="text-[11px] font-black uppercase tracking-widest text-slate-400">Pattern Safety</p><p className="mt-2 text-2xl font-black text-slate-900">{rulesLoaded ? enabledPatternCount : '—'}</p><p className="mt-1 text-sm font-medium text-slate-500">{rulesLoaded ? `${patterns.length} rule(s) currently configured` : 'Rules unavailable'}</p></div>
        <div className="rounded-[1.5rem] border border-slate-200 bg-slate-50 px-5 py-4"><p className="text-[11px] font-black uppercase tracking-widest text-slate-400">Roster Horizon</p><p className="mt-2 text-2xl font-black text-slate-900">{horizon === '' ? '—' : `${horizon} days`}</p><p className="mt-1 text-sm font-medium text-slate-500">Planning window</p></div>
      </div>
    </header>
    {error && <p role="alert" className="rounded-lg bg-red-50 p-4 text-red-700">{error}</p>}
    {rulesError && <p role="alert" className="rounded-lg bg-red-50 p-4 text-red-700">{rulesError}</p>}
    <nav aria-label="Rostering settings sections" className="rounded-[2rem] border border-slate-200 bg-white p-3 shadow-sm grid gap-3 lg:grid-cols-3">
      {sections.map(item => <button key={item.id} type="button" onClick={() => setSection(item.id)} aria-pressed={section === item.id} className={`flex items-start gap-4 rounded-[1.5rem] border px-5 py-4 text-left transition-all ${section === item.id ? 'border-primary bg-primary/5 shadow-sm' : 'border-slate-200 bg-slate-50/60 hover:bg-slate-50'}`}>
        <span className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl ${section === item.id ? 'bg-primary text-white' : 'border border-slate-200 bg-white text-slate-500'}`}><item.icon size={18} /></span>
        <span className="min-w-0"><span className={`block text-sm font-black ${section === item.id ? 'text-primary' : 'text-slate-900'}`}>{item.label}</span><span className="block mt-1 text-sm font-medium text-slate-500">{item.description}</span></span>
      </button>)}
    </nav>
    {section === 'catalogs' && <section className="bg-white border border-slate-200 rounded-[2rem] shadow-sm overflow-hidden">
      <div className="p-6 lg:p-8 border-b border-slate-100 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div><p className="flex items-center gap-2 text-slate-400 text-[11px] font-black uppercase tracking-[0.18em] mb-2"><Settings size={13} />Catalog Workspace</p><h2 className="text-2xl font-black text-slate-900 mb-2">{currentCatalog.label}</h2><p className="text-sm text-slate-500 font-medium">{currentCatalog.description}</p></div>
        <div className="flex items-center gap-3">
          <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-right"><p className="text-[11px] font-black uppercase tracking-[0.18em] text-slate-400">Records</p><p className="mt-1 text-lg font-black text-slate-900">{loading || error ? '—' : rows.length}</p></div>
          <button type="button" onClick={() => void loadCatalog()} disabled={loading || busy} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-2xl text-sm font-bold bg-slate-100 text-slate-700 hover:bg-slate-200 disabled:opacity-60"><RotateCcw size={16} />{loading ? 'Syncing…' : 'Sync'}</button>
        </div>
      </div>
      <div className="p-6 lg:p-8 grid gap-6 xl:grid-cols-[280px_minmax(0,1fr)]">
        <nav aria-label="Catalog navigation" className="rounded-[1.75rem] border border-slate-200 bg-white p-3 h-fit xl:sticky xl:top-28">
          <p className="px-3 pt-1 pb-3 text-[11px] font-black uppercase tracking-widest text-slate-600">Catalog Navigation</p>
          <div className="space-y-1">{catalogs.map(item => <button key={item.value} type="button" onClick={() => setCatalog(item.value)} aria-current={catalog === item.value ? 'page' : undefined} className={`w-full flex items-center justify-between gap-3 p-3 rounded-xl text-sm text-left transition-colors ${catalog === item.value ? 'bg-blue-50 font-bold text-blue-700 ring-1 ring-inset ring-blue-100' : 'font-semibold text-slate-700 hover:bg-slate-50 hover:text-slate-900'}`}><span>{item.label}</span>{catalog === item.value && !loading && !error && <span className="text-xs font-bold">{rows.length}</span>}</button>)}</div>
        </nav>
        <section className="min-w-0 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-base font-black text-slate-900">{currentCatalog.label}</h3>
            <button type="button" onClick={openCreate} disabled={loading || busy} className="inline-flex items-center gap-2 rounded-2xl bg-primary px-4 py-2.5 text-sm font-bold text-on-primary hover:opacity-90 disabled:opacity-60"><Plus size={16} />Add {currentCatalog.singular.toLowerCase()}</button>
          </div>
          <div className="space-y-3">
            {loading ? <p role="status" className="text-sm text-slate-500">Loading catalog...</p> : <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {rows.map(row => <div key={row.id} className={`p-4 rounded-2xl bg-slate-50 border border-slate-100 overflow-hidden ${(row.status || 'ACTIVE').toUpperCase() === 'INACTIVE' ? 'opacity-70 grayscale' : ''}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0"><p className="font-black text-slate-900 break-words">{row.name} {catalog === 'shift' && <span className="text-xs font-mono text-slate-500">({row.alias})</span>}</p>{catalog === 'shift' && <p className="text-xs font-mono text-slate-500">{row.start_time}–{row.end_time}</p>}{catalog === 'leave_types' && <><p className="text-xs text-slate-500 mt-1"><span className="mr-2 rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-bold uppercase text-blue-700">{entitlementPeriodOf(row.entitlement_key) === 'monthly' ? 'Monthly' : 'Yearly'}</span><span className="font-mono break-words">{row.entitlement_key || deriveYearlyLeaveEntitlementKey(row.name) || 'No entitlement key'}</span></p>{(() => { const used = row.entitlement_key ? contractUsage.get(row.entitlement_key) ?? 0 : 0; return used ? <p className="text-xs text-slate-500 font-medium mt-1">On {used} contract{used === 1 ? '' : 's'}</p> : <p className="text-xs text-amber-700 font-bold mt-1">Not on any contract — approved requests won't deduct</p>; })()}{row.effective_from && <p className="text-xs text-slate-500 font-medium mt-1">Effective from {String(row.effective_from).slice(0, 10)}</p>}</>}{row.description && <p className="text-xs text-slate-500 font-medium mt-1 break-words">{row.description}</p>}</div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button type="button" disabled={busy} title={`Edit ${row.name}`} aria-label={`Edit ${row.name}`} className="p-2 rounded-xl bg-white border border-slate-200 text-slate-500 hover:text-slate-700 hover:bg-slate-50 disabled:opacity-60" onClick={() => openEdit(row)}><Pencil size={16} /></button>
                    <button type="button" disabled={busy} title={`Delete ${row.name}`} aria-label={`Delete ${row.name}`} className="p-2 rounded-xl bg-white border border-slate-200 text-slate-500 hover:text-error hover:bg-error-container disabled:opacity-60" onClick={() => void remove(row)}><Trash2 size={16} /></button>
                  </div>
                </div>
                {(row.status || 'ACTIVE').toUpperCase() === 'INACTIVE' && <div className="mt-4 -mx-4 -mb-4 px-4 py-2 bg-rose-600 text-white text-xs font-black">Deactivated</div>}
              </div>)}
              {!rows.length && !error && <p className="text-sm text-slate-600 font-medium">No {currentCatalog.label.toLowerCase()} yet.</p>}
            </div>}
          </div>
        </section>
      </div>
    </section>}
    {section === 'horizon' && <section className="bg-white border border-slate-200 rounded-[2rem] shadow-sm overflow-hidden">
      <div className="p-6 lg:p-8 border-b border-slate-100 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div><p className="flex items-center gap-2 text-slate-400 text-[11px] font-black uppercase tracking-[0.18em] mb-2"><CalendarDays size={13} />Planning Defaults</p><h2 className="text-2xl font-black text-slate-900 mb-2">Roster Planning</h2><p className="text-sm text-slate-500 font-medium">Configure the planning horizon used for staff rosters.</p></div>
        <button disabled={busy || horizon === ''} onClick={() => void saveHorizon()} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-2xl text-sm font-bold bg-primary text-on-primary hover:opacity-90 disabled:opacity-60"><Save size={16} />Save</button>
      </div>
      <div className="p-6 lg:p-8 grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <label className="block space-y-2"><span className="text-[10px] font-black text-slate-400 uppercase tracking-widest px-1">Roster Planning Horizon (days)</span><input type="number" min="1" step="1" className="w-full bg-slate-50 border-none rounded-2xl h-12 px-4 text-sm font-bold focus:ring-2 focus:ring-primary/20 transition-all shadow-inner" value={horizon} onChange={event => setHorizon(event.target.value === '' ? '' : Number(event.target.value))} /></label>
        <div className="rounded-[1.75rem] border border-slate-200 bg-slate-50 p-5 space-y-4 h-fit"><div><p className="text-[11px] font-black uppercase tracking-[0.18em] text-slate-400">Planning Summary</p><h3 className="mt-2 text-lg font-black text-slate-900">Current Defaults</h3></div><div className="rounded-2xl border border-slate-200 bg-white px-4 py-3"><p className="text-[11px] font-black uppercase tracking-[0.18em] text-slate-400">Roster Horizon</p><p className="mt-1 text-base font-black text-slate-900">{horizon === '' ? '—' : `${horizon} days`}</p></div></div>
      </div>
    </section>}
    {section === 'patterns' && <section className="bg-white border border-slate-200 rounded-[2rem] shadow-sm overflow-hidden">
      <div className="p-6 lg:p-8 border-b border-slate-100 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div><p className="flex items-center gap-2 text-slate-400 text-[11px] font-black uppercase tracking-[0.18em] mb-2"><ShieldAlert size={13} />Safety Rules</p><h2 className="text-2xl font-black text-slate-900 mb-2">Pattern Constraints</h2><p className="text-sm text-slate-500 font-medium">Enable or disable global shift sequence rules.</p></div>
        <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-right"><p className="text-[11px] font-black uppercase tracking-[0.18em] text-slate-400">Enabled</p><p className="mt-1 text-lg font-black text-slate-900">{rulesLoaded ? enabledPatternCount : '—'}</p></div>
      </div>
      <div className="p-6 lg:p-8">
        <div className="rounded-[1.75rem] border border-slate-200 overflow-hidden divide-y divide-slate-100">
          {patterns.map((pattern, index) => {
            const label = String(pattern.label ?? (Array.isArray(pattern.pattern) ? pattern.pattern.join(' → ') : pattern.pattern ?? pattern.name ?? `Rule ${index + 1}`));
            const description = String(pattern.reason ?? pattern.description ?? '');
            const enabled = Boolean(pattern.active ?? pattern.enabled ?? true);
            return <div key={index} className="p-6 flex items-center justify-between gap-4 hover:bg-slate-50/50 transition-colors">
              <div className="flex min-w-0 items-center gap-5"><div className={`w-12 h-12 shrink-0 rounded-2xl flex items-center justify-center ${enabled ? 'bg-rose-50 text-rose-600' : 'bg-slate-100 text-slate-400'}`}><ShieldAlert size={20} /></div><div className="min-w-0"><h3 className="font-bold text-slate-900 break-words">{label} {!enabled && <span className="text-[10px] bg-slate-200 text-slate-500 px-2 py-0.5 rounded-full uppercase tracking-widest">Disabled</span>}</h3>{description && <p className="text-xs text-slate-500 font-medium mt-0.5 break-words">{description}</p>}</div></div>
              <button type="button" role="switch" aria-label={label} aria-checked={enabled} disabled={busy} onClick={() => void savePatterns(patterns.map((item, i) => i === index ? { ...item, active: !enabled, enabled: !enabled } : item))} className={`w-12 h-6 shrink-0 rounded-full relative transition-all duration-300 disabled:opacity-60 ${enabled ? 'bg-rose-600' : 'bg-slate-200'}`}><span className={`absolute top-1 w-4 h-4 bg-white rounded-full transition-all duration-300 ${enabled ? 'left-7' : 'left-1'}`} /></button>
            </div>;
          })}
          {rulesLoaded && !patterns.length && <div className="p-8 text-center"><p className="text-sm text-slate-500 font-medium">No forbidden patterns configured yet.</p>{!patternRecord && <button disabled={busy} onClick={() => void savePatterns(toSolverForbiddenPatterns(DEFAULT_FORBIDDEN_PATTERNS))} className="mt-4 inline-flex items-center justify-center gap-2 bg-primary text-on-primary px-4 py-3 rounded-2xl text-sm font-black hover:opacity-90 disabled:opacity-60"><Plus size={16} />Create default rules</button>}</div>}
        </div>
      </div>
    </section>}
    {formOpen && <CatalogFormDialog title={`${editId === null ? 'Add' : 'Edit'} ${currentCatalog.singular.toLowerCase()}`} description={currentCatalog.description} editing={editId !== null} onClose={closeForm}>{catalogForm()}</CatalogFormDialog>}
    {confirmDialog}
  </div>;
}
