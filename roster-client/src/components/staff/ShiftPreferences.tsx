import { useEffect, useMemo, useState } from 'react';
import { Award, ChevronLeft, ChevronRight, Circle, Heart, Lock } from 'lucide-react';
import { cn } from '../../lib/utils';
import { getPoolDemand } from '../../lib/api';
import {
  addIsoDays, earliestPreferredShiftDate, isoDatesBetween, planPreferredShiftRanges, preferredShiftKeyLabel,
  preferredShiftKeysHeld, staffRequestTitle, startOfIsoWeek, type PreferredShiftRange,
} from '../../lib/shiftRequests';
import type { ServerEmployeeRosteringByDate } from '../../services/api-rosterings';
import type { StaffRequest } from '../../services/api-staff-requests';
import CatalogSelect from '../ui/CatalogSelect';
import { useConfirm } from '../ui/ConfirmDialog';

export type ShiftOption = { alias: string; name: string; start: string; end: string };

type ShiftPreferencesProps = {
  shifts: ShiftOption[];
  pools: string[];
  roster: ServerEmployeeRosteringByDate;
  requests: StaffRequest[];
  balances: Record<string, number> | null | undefined;
  loading: boolean;
  onSubmitRange: (range: PreferredShiftRange, reason: string) => Promise<StaffRequest>;
};

const AUTOMATIC = 'auto';
const RING_RADIUS = 52;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

const formatDay = (iso: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { ...options, timeZone: 'UTC' });
const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;

/** Limits the choices to shifts the staff member's pools actually run; all shifts when that isn't known. */
function usePoolShifts(shifts: ShiftOption[], pools: string[]) {
  const poolKey = pools.filter(Boolean).join('|');
  const [demandShifts, setDemandShifts] = useState<Set<string>>(new Set());
  useEffect(() => {
    let cancelled = false;
    setDemandShifts(new Set());
    if (!poolKey) return;
    Promise.all(poolKey.split('|').map(id => getPoolDemand(id).catch(() => null))).then(results => {
      if (cancelled) return;
      const names = results.flatMap(result => (result?.demand_matrix ?? []).map(row => String(row?.shift ?? '').trim().toUpperCase()));
      setDemandShifts(new Set(names.filter(Boolean)));
    });
    return () => { cancelled = true; };
  }, [poolKey]);
  return useMemo(() => {
    const matching = shifts.filter(shift => demandShifts.has(shift.name.trim().toUpperCase()) || demandShifts.has(shift.alias.toUpperCase()));
    return matching.length ? matching : shifts;
  }, [shifts, demandShifts]);
}

export default function ShiftPreferences({ shifts, pools, roster, requests, balances, loading, onSubmitRange }: ShiftPreferencesProps) {
  const earliest = earliestPreferredShiftDate();
  const firstWeek = startOfIsoWeek(earliest);
  const [weekStart, setWeekStart] = useState(firstWeek);
  const [selections, setSelections] = useState<Record<string, string>>({});
  const [balanceKey, setBalanceKey] = useState(AUTOMATIC);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [confirm, confirmDialog] = useConfirm();
  const options = usePoolShifts(shifts, pools);

  // The server accepts a second request for the same day and charges for it again, so taken days are locked here.
  const requestByDate = useMemo(() => {
    const map = new Map<string, StaffRequest>();
    for (const request of requests) {
      if (request.status === 'REJECTED') continue;
      for (const date of isoDatesBetween(request.start_date, request.end_date)) {
        if (map.get(date)?.status !== 'APPROVED') map.set(date, request);
      }
    }
    return map;
  }, [requests]);

  const heldKeys = preferredShiftKeysHeld(balances);
  const onlyKey = heldKeys.includes(balanceKey) ? balanceKey : undefined;
  const available = (onlyKey ? [onlyKey] : heldKeys).reduce((total, key) => total + Math.max(0, Math.floor(balances![key])), 0);
  const picked = Object.fromEntries(Object.entries(selections).filter(([date, alias]) =>
    date >= earliest && !requestByDate.has(date) && options.some(shift => shift.alias === alias)));
  const pickedCount = Object.keys(picked).length;
  const ranges = planPreferredShiftRanges(picked, balances, onlyKey);
  const left = Math.max(0, available - pickedCount);
  const days = Array.from({ length: 7 }, (_, index) => addIsoDays(weekStart, index));
  const pickedElsewhere = Object.keys(picked).filter(date => !days.includes(date)).length;

  const toggle = (date: string, alias: string) => {
    setSuccess('');
    if (picked[date] !== alias && !picked[date] && pickedCount >= available) {
      setError(`You can pick up to ${plural(available, 'day')} with this balance.`);
      return;
    }
    setError('');
    const next = { ...picked };
    if (next[date] === alias) delete next[date];
    else next[date] = alias;
    setSelections(next);
  };

  const save = async () => {
    if (saving || !ranges?.length) return;
    const shiftName = (alias: string) => options.find(shift => shift.alias === alias)?.name ?? alias;
    const confirmed = await confirm({
      title: 'Save preferred shifts?',
      confirmLabel: 'Save preferences',
      message: <>
        <p>These are approved immediately and use {plural(pickedCount, 'credit')}. They can't be withdrawn afterwards.</p>
        <ul className="mt-3 max-h-48 space-y-1 overflow-y-auto">
          {ranges.map(range => <li key={range.start_date} className="font-semibold text-slate-800">
            {shiftName(range.shift)}: {formatDay(range.start_date, { month: 'short', day: 'numeric' })}{range.days > 1 && ` – ${formatDay(range.end_date, { month: 'short', day: 'numeric' })}`}
            <span className="block text-xs font-normal text-slate-500">{plural(range.days, 'credit')} from {preferredShiftKeyLabel(range.entitlement_key)}</span>
          </li>)}
        </ul>
      </>,
    });
    if (!confirmed) return;
    setSaving(true);
    setError('');
    setSuccess('');
    const unsaved = { ...picked };
    let savedDays = 0;
    try {
      for (const range of ranges) {
        await onSubmitRange(range, reason.trim());
        for (const date of isoDatesBetween(range.start_date, range.end_date)) delete unsaved[date];
        savedDays += range.days;
      }
      setReason('');
    } catch (cause) {
      setError(`${cause instanceof Error ? cause.message : 'Unable to save preferences.'}${savedDays ? ' The remaining days are still selected.' : ''}`);
    } finally {
      setSelections(unsaved);
      if (savedDays) setSuccess(`${plural(savedDays, 'preferred shift day')} approved. The roster will be updated on its next run.`);
      setSaving(false);
    }
  };

  return (
    <div className="space-y-8">
      {confirmDialog}
      <div className="border-b border-slate-100 pb-4">
        <h2 className="mb-2 text-3xl font-extrabold tracking-tight text-slate-950">Set Preference</h2>
        <p className="max-w-2xl text-sm leading-relaxed text-slate-600">Choose the shifts you would like to work on specific days. Each day uses one preferred shift credit.</p>
      </div>

      <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-12">
        <section aria-labelledby="weekly-preferences" className="min-w-0 rounded-2xl border border-slate-100 bg-white p-4 shadow-sm sm:p-7 lg:col-span-8">
          <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
            <div>
              <h3 id="weekly-preferences" className="text-base font-bold text-slate-900">Weekly Preferences</h3>
              <p className="mt-0.5 text-xs text-slate-500">Set your preferred shift for each day.</p>
            </div>
            <ul className="flex flex-wrap items-center gap-4 text-[10px] font-bold uppercase tracking-wider">
              <li className="flex items-center gap-1.5 text-teal-700"><span className="h-2.5 w-2.5 rounded-full bg-teal-600" />Preferred</li>
              <li className="flex items-center gap-1.5 text-slate-600"><span className="h-2.5 w-2.5 rounded-full border border-slate-300 bg-slate-100" />Neutral</li>
              <li className="flex items-center gap-1.5 text-slate-500"><Lock size={11} />Not available</li>
            </ul>
          </div>

          <div className="mb-5 flex items-center justify-between gap-3">
            <button type="button" aria-label="Previous week" disabled={weekStart <= firstWeek} onClick={() => setWeekStart(addIsoDays(weekStart, -7))} className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"><ChevronLeft size={16} /></button>
            <p aria-live="polite" className="text-xs font-bold text-slate-800">{formatDay(days[0], { month: 'short', day: 'numeric' })} – {formatDay(days[6], { month: 'short', day: 'numeric', year: 'numeric' })}</p>
            <button type="button" aria-label="Next week" onClick={() => setWeekStart(addIsoDays(weekStart, 7))} className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50"><ChevronRight size={16} /></button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] table-fixed border-separate border-spacing-2">
              <thead>
                <tr>
                  <th scope="col" className="w-28 text-left text-[10px] font-bold uppercase tracking-wider text-slate-400">Shift</th>
                  {days.map(date => <th key={date} scope="col" className="rounded-t-xl bg-slate-50 py-2.5 text-center text-xs font-bold text-slate-800">
                    {formatDay(date, { weekday: 'short' })}
                    <span className="block text-[10px] font-semibold text-slate-400">{formatDay(date, { month: 'short', day: 'numeric' })}</span>
                  </th>)}
                </tr>
              </thead>
              <tbody>
                {options.map(shift => <tr key={shift.alias}>
                  <th scope="row" className="text-left align-middle">
                    <span className="block text-xs font-bold text-slate-900">{shift.name}</span>
                    <span className="mt-0.5 block text-[10px] font-semibold text-slate-400">{shift.start} — {shift.end}</span>
                  </th>
                  {days.map(date => {
                    const request = requestByDate.get(date);
                    const approved = request?.status === 'APPROVED' && request.request_category === 'SHIFT' && !request.metadata?.swap && request.shift === shift.alias;
                    const selected = picked[date] === shift.alias;
                    const rostered = roster[date]?.shift === shift.alias;
                    const locked = date < earliest || Boolean(request);
                    const why = request ? `${staffRequestTitle(request)}, ${request.status.toLowerCase()}` : date < earliest ? 'Too soon to request' : '';
                    return <td key={date} className="p-0">
                      <button type="button" aria-pressed={selected || approved} title={why || undefined}
                        aria-label={`${shift.name} on ${formatDay(date, { weekday: 'long', month: 'long', day: 'numeric' })}${why ? ` (${why})` : ''}${rostered ? ', currently rostered' : ''}`}
                        disabled={locked || saving || loading || !available} onClick={() => toggle(date, shift.alias)}
                        className={cn('flex h-14 w-full flex-col items-center justify-center gap-0.5 rounded-xl border transition-colors disabled:cursor-not-allowed',
                          approved ? 'border-teal-200 bg-teal-50 text-teal-700'
                            : selected ? 'border-teal-600 bg-teal-600 text-white hover:bg-teal-700'
                              : locked ? 'border-slate-100 bg-slate-100/70 text-slate-300'
                                : 'border-slate-200/70 bg-slate-50 text-slate-300 hover:border-teal-400')}>
                        {approved || selected ? <Heart size={18} fill="currentColor" /> : locked ? <Lock size={13} /> : <Circle size={11} />}
                        {(approved || rostered) && <span className={cn('text-[9px] font-bold', selected ? 'text-white' : approved ? 'text-teal-700' : 'text-slate-500')}>{approved ? 'Approved' : 'Rostered'}</span>}
                      </button>
                    </td>;
                  })}
                </tr>)}
              </tbody>
            </table>
          </div>
          {loading ? <p role="status" className="py-6 text-center text-xs text-slate-500">Loading shifts and balance...</p>
            : !options.length && <p role="status" className="py-6 text-center text-xs text-slate-500">No active shifts. An administrator must add them in Settings.</p>}

          <div className="mt-6 grid gap-4 sm:grid-cols-2">
            {heldKeys.length > 1 && <div className="space-y-1.5">
              <p className="px-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">Use credits from</p>
              <CatalogSelect value={onlyKey ?? AUTOMATIC} onChange={value => { setBalanceKey(value); setError(''); }}
                options={[{ value: AUTOMATIC, label: 'Automatic (monthly first)' }, ...heldKeys.map(key => ({ value: key, label: `${preferredShiftKeyLabel(key)} (${balances![key]} left)` }))]} />
            </div>}
            <label className={cn('space-y-1.5', heldKeys.length <= 1 && 'sm:col-span-2')}>
              <span className="block px-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">Reason (optional)</span>
              <input value={reason} maxLength={250} onChange={event => setReason(event.target.value)} className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600" />
            </label>
          </div>

          {!ranges && !saving && <p role="alert" className="mt-4 rounded-xl border border-red-100 bg-red-50 p-3 text-xs font-medium text-red-700">This balance doesn't cover {plural(pickedCount, 'day')}. Remove some days or use another balance.</p>}
          {error && <p role="alert" className="mt-4 rounded-xl border border-red-100 bg-red-50 p-3 text-xs font-medium text-red-700">{error}</p>}
          {success && <p role="status" className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-medium text-emerald-800">{success}</p>}

          <div className="mt-6 flex flex-col items-stretch justify-between gap-4 border-t border-slate-100 pt-5 sm:flex-row sm:items-center">
            <p className="text-[11px] font-semibold text-slate-500">
              {pickedCount ? `${plural(pickedCount, 'day')} selected${pickedElsewhere ? `, ${pickedElsewhere} in other weeks` : ''}` : 'Click a cell to select it. One shift per day.'}
            </p>
            <div className="flex gap-3">
              {pickedCount > 0 && <button type="button" disabled={saving} onClick={() => { setSelections({}); setError(''); }} className="rounded-xl border border-slate-200 px-5 py-2.5 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50">Clear</button>}
              <button type="button" disabled={saving || loading || !ranges?.length} onClick={save} className="flex-1 rounded-xl bg-blue-600 px-8 py-2.5 text-xs font-bold text-white shadow-md shadow-blue-600/10 hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50">{saving ? 'Saving...' : 'Save Preferences'}</button>
            </div>
          </div>
        </section>

        <div className="space-y-6 lg:col-span-4">
          <section aria-labelledby="preference-balance" className="rounded-2xl border border-slate-100 bg-white p-7 shadow-sm">
            <h3 id="preference-balance" className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Preferred shift balance</h3>
            <div className="relative mx-auto my-6 h-32 w-32">
              <svg viewBox="0 0 120 120" aria-hidden="true" className="h-full w-full -rotate-90">
                <circle cx="60" cy="60" r={RING_RADIUS} fill="none" strokeWidth="7" className="stroke-slate-100" />
                {left > 0 && <circle cx="60" cy="60" r={RING_RADIUS} fill="none" strokeWidth="7" strokeDasharray={RING_LENGTH} strokeDashoffset={RING_LENGTH * (1 - left / available)} className="stroke-blue-600 transition-[stroke-dashoffset] motion-reduce:transition-none" />}
              </svg>
              <p className="absolute inset-0 flex items-center justify-center text-3xl font-extrabold text-slate-900">{loading ? '–' : left}</p>
            </div>
            <p className="text-center text-sm font-bold text-slate-900">{pickedCount ? 'Credits left after saving' : 'Credits left'}</p>
            {heldKeys.length > 0 ? <dl className="mt-4 space-y-2 border-t border-slate-100 pt-4">
              {heldKeys.map(key => <div key={key} className="flex justify-between gap-3 text-xs"><dt className="text-slate-500">{preferredShiftKeyLabel(key)}</dt><dd className="font-bold text-slate-900">{balances![key]}</dd></div>)}
            </dl> : !loading && <p className="mt-3 text-center text-xs leading-relaxed text-slate-500">You have no preferred shift credits. Ask an administrator to add them to your contract.</p>}
          </section>

          <section aria-labelledby="preference-rules" className="rounded-2xl border border-slate-100 bg-slate-50/60 p-6">
            <h3 id="preference-rules" className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-800"><Award size={16} className="text-slate-400" />Request rules</h3>
            <ul className="mt-4 list-disc space-y-3 pl-4 text-xs leading-relaxed text-slate-600 marker:text-blue-600">
              <li>The earliest date you can choose is {formatDay(earliest, { weekday: 'short', month: 'short', day: 'numeric' })}.</li>
              <li>Preferences are approved immediately and can't be withdrawn.</li>
              <li>Days with an approved or pending request are locked.</li>
              <li>For time off, use the Leave tab.</li>
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}
