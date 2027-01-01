import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '../../lib/utils';
import type { ServerEmployeeRosteringByDate } from '../../services/api-rosterings';

type CalendarShift = { name: string; alias?: string | null; start_time?: string; end_time?: string };

const DAY_MINUTES = 24 * 60;
const HOUR_TICKS = Array.from({ length: 13 }, (_, index) => index * 2);

const toIso = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const addDays = (date: Date, amount: number) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + amount);
const startOfWeek = (date: Date) => addDays(date, -((date.getDay() + 6) % 7));
const parseIso = (iso: string) => {
  const [year, month, day] = iso.split('-').map(Number);
  return new Date(year, month - 1, day);
};
const weekOverlapsMonth = (weekStart: Date, month: Date) => {
  const weekEnd = addDays(weekStart, 6);
  const monthStart = new Date(month.getFullYear(), month.getMonth(), 1);
  const monthEnd = new Date(month.getFullYear(), month.getMonth() + 1, 0);
  return weekStart <= monthEnd && weekEnd >= monthStart;
};
const parseMinutes = (time?: string) => {
  const match = /^(\d{1,2}):(\d{2})/.exec(time?.trim() ?? '');
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};
const weekAnchor = (month: Date, selectedDate: string | null) =>
  startOfWeek(selectedDate && weekOverlapsMonth(startOfWeek(parseIso(selectedDate)), month) ? parseIso(selectedDate) : month);

type EmployeeCalendarProps = {
  assignments: ServerEmployeeRosteringByDate;
  shifts: CalendarShift[];
  month: Date;
  selectedDate: string | null;
  loading: boolean;
  error?: string | null;
  requestError?: string;
  onMonthChange: (month: Date) => void;
  onSelectDate: (date: string) => void;
};

export default function EmployeeCalendar({ assignments, shifts, month, selectedDate, loading, error, requestError, onMonthChange, onSelectDate }: EmployeeCalendarProps) {
  const [view, setView] = useState<'month' | 'week'>('month');
  const [weekStart, setWeekStart] = useState(() => weekAnchor(month, selectedDate));
  useEffect(() => {
    // Keep the visible week inside the month chosen by the parent (e.g. auto-snap or deep link).
    setWeekStart(current => weekOverlapsMonth(current, month) ? current : weekAnchor(month, selectedDate));
  }, [month, selectedDate]);
  const shiftVisual = (shift = '') => {
    const raw = shift.trim();
    const code = raw.slice(0, 1).toUpperCase();
    if (raw === 'V') return { code: 'V', label: 'Leave', time: '', badgeClass: 'bg-emerald-50 text-emerald-700 border border-emerald-200', barClass: 'bg-emerald-50 text-emerald-700 border border-dashed border-emerald-200', start: null, end: null, working: false };
    if (!raw || raw === 'O' || raw.toLowerCase() === 'off') return { code: 'O', label: 'Off', time: '', badgeClass: 'bg-slate-100 text-slate-700 border border-slate-200', barClass: 'bg-slate-100 text-slate-700 border border-dashed border-slate-200', start: null, end: null, working: false };
    const meta = shifts.find(item => item.alias === raw || item.name.toLowerCase() === raw.toLowerCase())
      ?? shifts.find(item => item.name.slice(0, 1).toUpperCase() === code);
    const label = meta?.name || raw;
    const name = label.toLowerCase();
    const badgeClass = name.includes('night') ? 'bg-indigo-50 text-indigo-800 border border-indigo-200'
      : /late|afternoon|evening/.test(name) ? 'bg-orange-50 text-orange-800 border border-orange-200'
      : /early|morning/.test(name) ? 'bg-amber-50 text-amber-800 border border-amber-200'
      : name.includes('day') ? 'bg-blue-50 text-blue-800 border border-blue-200'
      : 'bg-slate-50 text-slate-800 border border-slate-200';
    return { code: meta?.alias || code, label, time: meta?.start_time && meta.end_time ? `${meta.start_time} - ${meta.end_time}` : '', badgeClass, barClass: badgeClass, start: parseMinutes(meta?.start_time), end: parseMinutes(meta?.end_time), working: true };
  };
  const legend = new Map<string, ReturnType<typeof shiftVisual>>();
  for (const assignment of Object.values(assignments)) {
    if (!assignment.shift?.trim()) continue;
    const visual = shiftVisual(assignment.shift);
    legend.set(visual.code || visual.label, visual);
  }
  if (!legend.size) legend.set('O', shiftVisual('O'));
  const offset = (new Date(month.getFullYear(), month.getMonth(), 1).getDay() + 6) % 7;
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const today = new Date();
  const selected = selectedDate ? assignments[selectedDate] : undefined;
  const selectedVisual = shiftVisual(selected?.shift);
  const weekDays = Array.from({ length: 7 }, (_, index) => addDays(weekStart, index));
  const weekLabel = `${new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(weekDays[0])} – ${new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' }).format(weekDays[6])}`;
  const nowMinutes = today.getHours() * 60 + today.getMinutes();
  const shiftWeek = (direction: 1 | -1) => {
    const next = addDays(weekStart, direction * 7);
    setWeekStart(next);
    if (!weekOverlapsMonth(next, month)) {
      const anchor = direction === 1 ? next : addDays(next, 6);
      onMonthChange(new Date(anchor.getFullYear(), anchor.getMonth(), 1));
    }
  };
  const segmentsFor = (day: Date) => {
    const segments: { key: string; start: number; end: number; visual: ReturnType<typeof shiftVisual>; pool?: string | null; carried?: boolean; continues?: boolean }[] = [];
    // Overnight shifts from the previous day spill into the early hours of this row.
    const previous = assignments[toIso(addDays(day, -1))];
    if (previous?.shift?.trim()) {
      const visual = shiftVisual(previous.shift);
      if (visual.working && visual.start !== null && visual.end !== null && visual.end <= visual.start && visual.end > 0) {
        segments.push({ key: 'carried', start: 0, end: visual.end, visual, pool: previous.pool, carried: true });
      }
    }
    const assignment = assignments[toIso(day)];
    if (assignment?.shift?.trim() || assignment?.pool) {
      const visual = shiftVisual(assignment.shift);
      if (visual.working && visual.start !== null && visual.end !== null) {
        const overnight = visual.end <= visual.start;
        segments.push({ key: 'own', start: visual.start, end: overnight ? DAY_MINUTES : visual.end, visual, pool: assignment.pool, continues: overnight });
      } else {
        segments.push({ key: 'own', start: 0, end: DAY_MINUTES, visual, pool: assignment.pool });
      }
    }
    return segments;
  };

  return <section aria-label="Employee Calendar" className="bg-white rounded-2xl sm:rounded-[2rem] p-3 sm:p-8 shadow-sm border border-slate-100">
    {requestError && <p role="alert" className="text-sm text-red-700 mb-4">{requestError}</p>}
    <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4 mb-4 sm:mb-6">
      <div className="px-1 sm:px-0">
        <h3 className="text-lg sm:text-xl font-bold text-slate-900">Employee Calendar</h3>
        <p className="text-xs sm:text-sm text-slate-500">{view === 'month' ? 'Monthly assignments from rostering results.' : 'Weekly shift timeline from rostering results.'}</p>
      </div>
      <div className="flex w-full sm:w-auto flex-wrap items-center justify-between sm:justify-start gap-2 sm:gap-3">
        <div role="group" aria-label="Calendar view" className="inline-flex p-1 rounded-xl bg-slate-100 border border-slate-200">
          {(['month', 'week'] as const).map(option => <button type="button" key={option} aria-pressed={view === option} onClick={() => setView(option)} className={cn('px-3 py-1.5 rounded-lg text-xs font-bold capitalize transition-colors', view === option ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-500 hover:text-slate-700')}>{option}</button>)}
        </div>
        {view === 'month' ? <div className="flex items-center gap-1 sm:gap-2">
          <button type="button" aria-label="Previous calendar month" onClick={() => onMonthChange(new Date(month.getFullYear(), month.getMonth() - 1, 1))} className="p-2 text-slate-400 hover:text-slate-600"><ChevronLeft size={16} /></button>
          <div className="px-2 sm:px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs sm:text-sm font-bold text-slate-900 whitespace-nowrap">{new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' }).format(month)}</div>
          <button type="button" aria-label="Next calendar month" onClick={() => onMonthChange(new Date(month.getFullYear(), month.getMonth() + 1, 1))} className="p-2 text-slate-400 hover:text-slate-600"><ChevronRight size={16} /></button>
        </div> : <div className="flex items-center gap-1 sm:gap-2">
          <button type="button" aria-label="Previous calendar week" onClick={() => shiftWeek(-1)} className="p-2 text-slate-400 hover:text-slate-600"><ChevronLeft size={16} /></button>
          <div className="px-2 sm:px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs sm:text-sm font-bold text-slate-900 whitespace-nowrap">{weekLabel}</div>
          <button type="button" aria-label="Next calendar week" onClick={() => shiftWeek(1)} className="p-2 text-slate-400 hover:text-slate-600"><ChevronRight size={16} /></button>
        </div>}
      </div>
    </div>
    {loading ? <p role="status" className="py-10 text-center text-slate-500 font-medium">Loading employee rostering...</p>
      : error ? <p role="alert" className="py-10 text-center text-rose-700 font-semibold">{error}</p>
      : <>
        {!Object.keys(assignments).length && <p className="mb-4 text-sm text-slate-500">No saved roster assignments for this staff member.</p>}
        <div className="flex flex-wrap gap-1.5 sm:gap-2 mb-4 sm:mb-6">
          {[...legend.values()].sort((a, b) => a.label.localeCompare(b.label)).map(visual => <div key={`${visual.code}-${visual.label}`} className={cn('inline-flex items-center gap-1.5 sm:gap-2 px-2 sm:px-3 py-1 sm:py-1.5 rounded-lg sm:rounded-xl', visual.badgeClass)}>
            <span className="text-[10px] font-black uppercase tracking-widest">{visual.code}</span>
            <span className="text-[11px] sm:text-xs font-extrabold">{visual.label}</span>
            {visual.time && <span className="text-[11px] sm:text-xs font-semibold opacity-70">{visual.time}</span>}
          </div>)}
        </div>
        {view === 'week' ? <>
        <ul aria-label="Weekly shift agenda" className="sm:hidden space-y-2">
          {weekDays.map(day => {
            const iso = toIso(day);
            const focused = selectedDate === iso;
            const isToday = toIso(today) === iso;
            const segments = segmentsFor(day);
            return <li key={iso}>
              <button type="button" aria-label={`Week assignments for ${iso}`} aria-pressed={focused} onClick={() => onSelectDate(iso)} className={cn('w-full flex items-stretch gap-3 rounded-xl border p-2.5 text-left transition-colors', focused ? 'border-blue-600 bg-blue-50/40' : 'border-slate-200 bg-white', isToday && 'ring-2 ring-blue-600/20')}>
                <div className="w-12 shrink-0 text-center">
                  <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400">{new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(day)}</div>
                  <div className={cn('text-lg font-extrabold leading-tight', focused ? 'text-blue-700' : 'text-slate-900')}>{day.getDate()}</div>
                </div>
                <div className="min-w-0 flex-1 flex flex-col justify-center gap-1.5">
                  {!segments.length ? <span className="text-xs font-bold text-slate-300">No assignment</span>
                    : segments.map(segment => <div key={segment.key} className={cn('flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-lg px-2 py-1.5', segment.visual.barClass, segment.carried && 'opacity-60')}>
                      <span className="text-[10px] font-black uppercase tracking-widest">{segment.visual.code}</span>
                      <span className="text-xs font-extrabold">{segment.carried ? `${segment.visual.label} (cont.)` : segment.visual.label}</span>
                      {segment.visual.time && !segment.carried && <span className="text-[11px] font-semibold opacity-80">{segment.visual.time}</span>}
                      {segment.pool && <span className="basis-full text-[11px] font-semibold opacity-80 truncate">{segment.pool}</span>}
                    </div>)}
                </div>
              </button>
            </li>;
          })}
        </ul>
        <div className="hidden sm:block overflow-x-auto">
          <div role="region" aria-label="Weekly shift timeline" className="min-w-[720px]">
            <div className="grid grid-cols-[110px_1fr] gap-3 mb-2">
              <div />
              <div className="relative h-4">
                {HOUR_TICKS.map(hour => <span key={hour} className={cn('absolute text-[10px] font-bold text-slate-400', hour === 0 ? '' : hour === 24 ? '-translate-x-full' : '-translate-x-1/2')} style={{ left: `${(hour / 24) * 100}%` }}>{String(hour).padStart(2, '0')}:00</span>)}
              </div>
            </div>
            <div className="space-y-2">
              {weekDays.map(day => {
                const iso = toIso(day);
                const focused = selectedDate === iso;
                const isToday = toIso(today) === iso;
                const segments = segmentsFor(day);
                return <div key={iso} className="grid grid-cols-[110px_1fr] gap-3 items-stretch">
                  <button type="button" aria-label={`Week assignments for ${iso}`} aria-pressed={focused} onClick={() => onSelectDate(iso)} className={cn('rounded-xl border px-3 py-2 text-left transition-colors', focused ? 'border-blue-600 bg-blue-50/40' : 'border-slate-200 hover:bg-slate-50', isToday && 'ring-2 ring-blue-600/20')}>
                    <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400">{new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(day)}</div>
                    <div className={cn('text-sm font-extrabold', focused ? 'text-blue-700' : 'text-slate-900')}>{new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(day)}</div>
                  </button>
                  <div className={cn('relative h-14 rounded-xl border overflow-hidden cursor-pointer', focused ? 'border-blue-200 bg-blue-50/30' : 'border-slate-200 bg-slate-50/50')} onClick={() => onSelectDate(iso)}>
                    {HOUR_TICKS.slice(1, -1).map(hour => <div key={hour} className={cn('absolute inset-y-0 border-l', hour % 6 === 0 ? 'border-slate-200' : 'border-slate-100')} style={{ left: `${(hour / 24) * 100}%` }} />)}
                    {!segments.length && <div className="absolute inset-0 flex items-center px-3 text-xs font-bold text-slate-300">No assignment</div>}
                    {segments.map(segment => <div key={segment.key} title={`${segment.visual.label}${segment.visual.time ? ` (${segment.visual.time})` : ''}${segment.pool ? ` · ${segment.pool}` : ''}`}
                      className={cn('absolute top-2 bottom-2 px-2 flex items-center gap-2 min-w-0 overflow-hidden shadow-sm', segment.visual.barClass, segment.carried ? 'rounded-r-lg opacity-60' : segment.continues ? 'rounded-l-lg' : 'rounded-lg')}
                      style={{ left: `${(segment.start / DAY_MINUTES) * 100}%`, width: `${((segment.end - segment.start) / DAY_MINUTES) * 100}%` }}>
                      <span className="text-[10px] font-black uppercase tracking-widest shrink-0">{segment.visual.code}</span>
                      <span className="text-[11px] font-extrabold truncate">{segment.carried ? `${segment.visual.label} (cont.)` : segment.visual.label}</span>
                      {segment.pool && <span className="text-[11px] font-semibold opacity-80 truncate">{segment.pool}</span>}
                      {segment.visual.time && !segment.carried && <span className="text-[11px] font-semibold opacity-80 truncate">{segment.visual.time}</span>}
                    </div>)}
                    {isToday && <div aria-hidden className="absolute inset-y-0 w-0.5 bg-rose-500" style={{ left: `${(nowMinutes / DAY_MINUTES) * 100}%` }} />}
                  </div>
                </div>;
              })}
            </div>
          </div>
        </div>
        </> : <div className="sm:overflow-x-auto">
          <div className="grid grid-cols-7 gap-1 sm:gap-2 text-center mb-4 sm:min-w-[560px]">
            {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(day => <div key={day} className="text-[10px] font-bold text-slate-400 uppercase tracking-wider sm:tracking-widest">{day}</div>)}
            {Array.from({ length: offset }, (_, index) => <div key={`pad-${index}`} className="sm:aspect-square" />)}
            {Array.from({ length: days }, (_, index) => {
              const day = index + 1;
              const iso = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
              const assignment = assignments[iso];
              const visual = shiftVisual(assignment?.shift);
              const focused = selectedDate === iso;
              const isToday = today.getFullYear() === month.getFullYear() && today.getMonth() === month.getMonth() && today.getDate() === day;
              return <button type="button" key={iso} aria-label={`Assignments for ${iso}`} aria-pressed={focused} onClick={() => onSelectDate(iso)} className={cn('min-h-[3.25rem] sm:min-h-0 sm:aspect-[5/4] min-w-0 rounded-lg sm:rounded-xl border p-1 sm:p-2 flex flex-col items-center sm:items-stretch justify-between text-center sm:text-left transition-colors', focused ? 'border-blue-600 bg-blue-50/40' : 'border-slate-200 hover:bg-slate-50', isToday && 'ring-2 ring-blue-600/20')}>
                <div className={cn('text-xs sm:text-sm font-extrabold', focused ? 'text-blue-700' : 'text-slate-900')}>{day}</div>
                {assignment?.shift || assignment?.pool ? <>
                  <span aria-hidden="true" className={cn('sm:hidden inline-flex min-w-6 justify-center rounded-md px-1 py-0.5 text-[10px] font-black uppercase', visual.badgeClass)}>{visual.code}</span>
                  <div className="hidden sm:block mt-1 space-y-1 min-w-0">
                    <div className={cn('inline-flex flex-wrap items-center gap-1 px-2 py-1 rounded-lg w-fit', visual.badgeClass)}>
                      <span className="text-[10px] font-black uppercase tracking-widest">{visual.code}</span>
                      <span className="text-[11px] font-extrabold">{visual.label}</span>
                    </div>
                    <div className="text-xs font-bold text-slate-600 truncate">{assignment.pool || '-'}</div>
                    <div className="text-[11px] font-semibold text-slate-400 truncate">{visual.time || '-'}</div>
                  </div>
                </> : <div className="text-xs font-bold text-slate-300">-</div>}
              </button>;
            })}
          </div>
        </div>}
        <div className="mt-4 sm:mt-6 pt-4 sm:pt-6 border-t border-slate-100 px-1 sm:px-0">
          <div className="text-[10px] font-black uppercase tracking-widest text-slate-400">Selected Day</div>
          <div className="mt-2 flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2 sm:gap-4">
            <div className="text-sm font-bold text-slate-900">{selectedDate ? new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(parseIso(selectedDate)) : '-'}</div>
            <div className="flex flex-wrap items-center gap-2">
              {!selected?.shift && !selected?.pool ? <span className="text-xs font-semibold text-slate-400">No assignment</span> : <>
                <span className={cn('text-xs font-extrabold rounded-lg px-2 py-1', selectedVisual.badgeClass)}>Shift: {selectedVisual.label} ({selectedVisual.code})</span>
                <span className="text-xs font-extrabold text-slate-800 rounded-lg bg-slate-50 border border-slate-200 px-2 py-1">Pool: {selected.pool || '-'}</span>
                <span className="text-xs font-extrabold text-slate-800 rounded-lg bg-slate-50 border border-slate-200 px-2 py-1">Time: {selectedVisual.time || '-'}</span>
              </>}
            </div>
          </div>
        </div>
      </>}
  </section>;
}
