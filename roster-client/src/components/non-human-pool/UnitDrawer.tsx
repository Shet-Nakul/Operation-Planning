import { useEffect, useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { buildBlockBookings, dayLabel, WEEKDAYS } from '../../lib/nonHumanPools';
import { updateRenewableUnit, type DateRangeBlockBooking, type RenewableUnit, type WeeklyBlockBooking } from '../../services/api-resource-status';
import { unitStatusLabel, unitStatusStyle } from './unitStatus';

type Props = { unit: RenewableUnit; onClose: () => void; onSaved: () => void };

const BASE_STATUSES = ['AVAILABLE', 'IN_USE', 'MAINTENANCE'];
const fieldClass = 'min-w-0 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm';

function replaceAt<T>(rows: T[], index: number, changes: Partial<T>): T[] {
  return rows.map((row, position) => position === index ? { ...row, ...changes } : row);
}

export function UnitDrawer({ unit, onClose, onSaved }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [status, setStatus] = useState(unit.status);
  const [weekly, setWeekly] = useState(() => unit.block_bookings.filter((block): block is WeeklyBlockBooking => block.type === 'weekly'));
  const [dateRanges, setDateRanges] = useState(() => unit.block_bookings.filter((block): block is DateRangeBlockBooking => block.type === 'date_range'));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const save = async () => {
    setError('');
    setSaving(true);
    try {
      await updateRenewableUnit(unit.unit_id, {
        // An old expiry would turn a newly set status back to available.
        ...(status !== unit.status ? { status, status_till: null } : {}),
        block_bookings: buildBlockBookings(weekly, dateRanges),
      });
      onSaved();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to update the unit');
      setSaving(false);
    }
  };

  return <dialog ref={dialogRef} aria-labelledby="unit-drawer-title" onCancel={event => { event.preventDefault(); if (!saving) onClose(); }}
    className="fixed inset-y-0 left-auto right-0 m-0 h-dvh max-h-none w-full max-w-xl bg-white shadow-2xl backdrop:bg-black/50">
    <div className="flex h-full flex-col">
      <header className="flex items-start justify-between gap-4 border-b border-slate-200 p-6">
        <div>
          <h2 id="unit-drawer-title" className="text-xl font-extrabold text-slate-900">Unit {unit.unit_id}</h2>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-slate-500">
            <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${unitStatusStyle(unit.current_status).badge}`}>Now: {unitStatusLabel(unit.current_status)}</span>
            {unit.variant && <span>Variant: {unit.variant}</span>}
            {unit.status_till && <span>Until {unit.status_till.slice(0, 10)}</span>}
          </p>
        </div>
        <button type="button" onClick={onClose} disabled={saving} aria-label="Close" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X size={18} /></button>
      </header>

      <div className="flex-1 space-y-8 overflow-y-auto p-6">
        <section>
          <h3 className="font-bold text-slate-900">Base status</h3>
          <p className="mb-3 text-sm text-slate-500">Reservations and blocks can override this in the current status.</p>
          <div className="grid grid-cols-3 gap-2">
            {BASE_STATUSES.map(option => <button key={option} type="button" aria-pressed={status === option} onClick={() => setStatus(option)}
              className={`rounded-lg border py-2 text-sm font-bold ${status === option ? 'border-blue-700 bg-blue-50 text-blue-700' : 'border-slate-200 text-slate-600 hover:border-slate-300'}`}>{unitStatusLabel(option)}</button>)}
          </div>
        </section>

        <section>
          <h3 className="font-bold text-slate-900">Weekly blocks</h3>
          <p className="mb-3 text-sm text-slate-500">Recurring times when this unit is shown as blocked.</p>
          <div className="divide-y divide-slate-200 rounded-xl border border-slate-200">
            {WEEKDAYS.map(day => <div key={day} className="space-y-2 p-3">
              <div className="flex items-center justify-between"><span className="text-sm font-bold text-slate-800">{dayLabel(day)}</span>
                <button type="button" aria-label={`Add block on ${dayLabel(day)}`} onClick={() => setWeekly(rows => [...rows, { type: 'weekly', day, start: '08:00', end: '17:00' }])} className="flex items-center gap-1 text-xs font-bold text-blue-700 hover:underline"><Plus size={14} />Add block</button></div>
              {weekly.map((block, index) => block.day === day && <div key={index} className="flex flex-wrap items-center gap-2">
                <input type="time" aria-label={`${dayLabel(day)} block from`} value={block.start} onChange={event => setWeekly(rows => replaceAt(rows, index, { start: event.target.value }))} className={fieldClass} />
                <span className="text-sm text-slate-500">to</span>
                <input type="time" aria-label={`${dayLabel(day)} block to`} value={block.end} onChange={event => setWeekly(rows => replaceAt(rows, index, { end: event.target.value }))} className={fieldClass} />
                <input aria-label={`${dayLabel(day)} block reason`} placeholder="Reason (optional)" value={block.reason ?? ''} onChange={event => setWeekly(rows => replaceAt(rows, index, { reason: event.target.value }))} className={`${fieldClass} flex-1`} />
                <button type="button" aria-label={`Remove ${dayLabel(day)} block`} onClick={() => setWeekly(rows => rows.filter((_, position) => position !== index))} className="rounded-lg p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-600"><X size={16} /></button>
              </div>)}
            </div>)}
          </div>
        </section>

        <section>
          <div className="flex items-center justify-between"><h3 className="font-bold text-slate-900">Date-range blocks</h3>
            <button type="button" onClick={() => setDateRanges(rows => [...rows, { type: 'date_range', from: '', to: '' }])} className="flex items-center gap-1 text-xs font-bold text-blue-700 hover:underline"><Plus size={14} />Add date range</button></div>
          <p className="mb-3 text-sm text-slate-500">One-off periods, such as repairs. The unit is free again at the start of the end date.</p>
          {!dateRanges.length && <p className="text-sm text-slate-500">No date-range blocks.</p>}
          <div className="space-y-3">
            {dateRanges.map((block, index) => <div key={index} className="flex flex-wrap items-end gap-2 rounded-xl border border-slate-200 p-3">
              <label className="text-xs font-bold text-slate-600">Starts<input type="date" value={block.from.slice(0, 10)} onChange={event => setDateRanges(rows => replaceAt(rows, index, { from: event.target.value }))} className={`${fieldClass} mt-1 block font-normal`} /></label>
              <label className="text-xs font-bold text-slate-600">Free again on<input type="date" value={block.to.slice(0, 10)} onChange={event => setDateRanges(rows => replaceAt(rows, index, { to: event.target.value }))} className={`${fieldClass} mt-1 block font-normal`} /></label>
              <input aria-label="Date-range block reason" placeholder="Reason (optional)" value={block.reason ?? ''} onChange={event => setDateRanges(rows => replaceAt(rows, index, { reason: event.target.value }))} className={`${fieldClass} flex-1`} />
              <button type="button" aria-label="Remove date-range block" onClick={() => setDateRanges(rows => rows.filter((_, position) => position !== index))} className="rounded-lg p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-600"><X size={16} /></button>
            </div>)}
          </div>
        </section>
      </div>

      <footer className="border-t border-slate-200 p-4">
        {error && <p role="alert" className="mb-3 text-sm font-semibold text-red-700">{error}</p>}
        <div className="flex justify-end gap-3">
          <button type="button" onClick={onClose} disabled={saving} className="rounded-lg bg-slate-100 px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-200 disabled:opacity-50">Cancel</button>
          <button type="button" onClick={() => void save()} disabled={saving} className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-bold text-white hover:bg-blue-800 disabled:opacity-50">{saving ? 'Saving...' : 'Save unit'}</button>
        </div>
      </footer>
    </div>
  </dialog>;
}
