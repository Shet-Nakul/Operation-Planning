import { Plus, X } from 'lucide-react';
import { dayLabel, WEEKDAYS, type TimeRange, type WeekDraft } from '../../lib/nonHumanPools';
import type { Weekday } from '../../services/api-resource-status';

const DEFAULT_RANGE: TimeRange = { start: '08:00', end: '17:00' };

export function WeeklyHoursEditor({ value, onChange }: { value: WeekDraft; onChange: (value: WeekDraft) => void }) {
  const setDay = (day: Weekday, ranges: TimeRange[]) => onChange({ ...value, [day]: ranges });
  const update = (day: Weekday, index: number, changes: Partial<TimeRange>) =>
    setDay(day, value[day].map((range, position) => position === index ? { ...range, ...changes } : range));

  return <div className="divide-y divide-slate-200 rounded-xl border border-slate-200">
    {WEEKDAYS.map(day => {
      const ranges = value[day];
      const open = ranges.length > 0;
      return <div key={day} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start">
        <div className="flex items-center gap-3 sm:w-56 sm:shrink-0">
          <span className="w-24 text-sm font-bold text-slate-800">{dayLabel(day)}</span>
          <button type="button" aria-pressed={open} aria-label={`${dayLabel(day)} open`} onClick={() => setDay(day, open ? [] : [DEFAULT_RANGE])}
            className={`w-20 rounded-full border px-3 py-1 text-xs font-bold ${open ? 'border-teal-600 bg-teal-600 text-white hover:bg-teal-700' : 'border-slate-300 bg-white text-slate-500 hover:border-slate-400'}`}>
            {open ? 'Open' : 'Closed'}
          </button>
        </div>
        {open ? <div className="flex-1 space-y-2">
          {ranges.map((range, index) => <div key={index} className="flex items-center gap-2">
            <input type="time" aria-label={`${dayLabel(day)} range ${index + 1} from`} value={range.start} onChange={event => update(day, index, { start: event.target.value })} className="min-w-0 rounded-lg border border-slate-200 px-3 py-1.5 text-sm" />
            <span className="text-sm text-slate-500">to</span>
            <input type="time" aria-label={`${dayLabel(day)} range ${index + 1} to`} value={range.end} onChange={event => update(day, index, { end: event.target.value })} className="min-w-0 rounded-lg border border-slate-200 px-3 py-1.5 text-sm" />
            <button type="button" aria-label={`Remove ${dayLabel(day)} range ${index + 1}`} onClick={() => setDay(day, ranges.filter((_, position) => position !== index))} className="rounded-lg p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-600"><X size={16} /></button>
          </div>)}
          <button type="button" onClick={() => setDay(day, [...ranges, { start: '', end: '' }])} className="flex items-center gap-1 text-xs font-bold text-blue-700 hover:underline"><Plus size={14} />Add range</button>
        </div> : <p className="text-sm text-slate-500 sm:pt-1">No hours set</p>}
      </div>;
    })}
  </div>;
}
