import { useMemo, useState } from 'react';
import { ArrowRight, ArrowRightLeft, Check, ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { cn } from '../../lib/utils';
import { addIsoDays, startOfIsoWeek, toIsoDate } from '../../lib/shiftRequests';
import type { ServerEmployeeRosteringAssignment, ServerEmployeeRosteringByDate } from '../../services/api-rosterings';

export type UpcomingShift = { id: string; date: string; shift: string; pool?: string; label: string; time: string };
export type Colleague = { id: string; name: string; department: string; role: string; avatarUrl: string };
export type SwapPayload = { ownShiftAlias: string; ownDate: string; preferredShift: string; colleagueStaffId: string; justification: string };

type ShiftSwapProps = {
  upcomingShifts: UpcomingShift[];
  pendingSwapCount: number;
  colleagues: Colleague[];
  colleagueRosters: Record<string, ServerEmployeeRosteringByDate>;
  activeShiftAliases: Set<string>;
  shiftLabels: Record<string, { name: string; time: string }>;
  poolLabels: Record<string, string>;
  loading: boolean;
  draftKey: string;
  onSubmitSwap: (payload: SwapPayload) => Promise<void>;
};

type SwapDraft = { date: string; colleagueId: string; justification: string };

const JUSTIFICATION_LIMIT = 250;
const VISIBLE_SHIFTS = 2;

const formatDay = (iso: string, options: Intl.DateTimeFormatOptions = { weekday: 'short', month: 'short', day: 'numeric' }) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { ...options, timeZone: 'UTC' });

// The API has no draft status for requests, so a draft is kept in this browser only.
function readDraft(key: string): SwapDraft | null {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? 'null');
    return value && typeof value === 'object'
      ? { date: String(value.date ?? ''), colleagueId: String(value.colleagueId ?? ''), justification: String(value.justification ?? '').slice(0, JUSTIFICATION_LIMIT) }
      : null;
  } catch {
    return null;
  }
}

function Avatar({ colleague }: { colleague: Colleague }) {
  const [failed, setFailed] = useState(false);
  if (colleague.avatarUrl && !failed) return <img src={colleague.avatarUrl} alt="" onError={() => setFailed(true)} className="h-9 w-9 shrink-0 rounded-full object-cover" />;
  return <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-blue-100 text-xs font-bold text-blue-700">{colleague.name.split(' ').map(part => part[0]).join('').slice(0, 2)}</span>;
}

function StepTitle({ step, children }: { step: number; children: string }) {
  return <h3 className="flex items-center gap-2 text-sm font-extrabold text-slate-900"><span className="flex h-5 w-5 items-center justify-center rounded-lg bg-blue-50 text-xs font-bold leading-none text-blue-700">{step}</span>{children}</h3>;
}

export default function ShiftSwap({ upcomingShifts, pendingSwapCount, colleagues, colleagueRosters, activeShiftAliases, shiftLabels, poolLabels, loading, draftKey, onSubmitSwap }: ShiftSwapProps) {
  const [draft] = useState(() => readDraft(draftKey));
  const [selectedDate, setSelectedDate] = useState(draft?.date ?? '');
  const [colleagueId, setColleagueId] = useState(draft?.colleagueId ?? '');
  const [justification, setJustification] = useState(draft?.justification ?? '');
  const [browsedMonth, setBrowsedMonth] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [search, setSearch] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(draft ? 'Your saved draft was restored.' : '');

  const ownShift = upcomingShifts.find(shift => shift.date === selectedDate) ?? upcomingShifts[0];
  const colleague = colleagues.find(person => person.id === colleagueId);
  const shiftByDate = useMemo(() => new Map(upcomingShifts.map(shift => [shift.date, shift])), [upcomingShifts]);

  const shiftName = (alias: string) => shiftLabels[alias]?.name || alias;
  const poolName = (pool?: string) => (pool ? poolLabels[pool] || pool : '');
  const describe = (assignment: ServerEmployeeRosteringAssignment) => [shiftName(assignment.shift!), poolName(assignment.pool)].filter(Boolean).join(' - ');
  // A swap exchanges both people's shift and pool on the same date, so one of the two has to differ.
  const swappable = (own: UpcomingShift | undefined, other: ServerEmployeeRosteringAssignment | undefined): other is ServerEmployeeRosteringAssignment =>
    Boolean(own && other?.shift && activeShiftAliases.has(other.shift) && (other.shift !== own.shift || (other.pool || '') !== (own.pool || '')));

  const assignmentOn = (id: string, date?: string) => (date ? colleagueRosters[id]?.[date] : undefined);
  const target = colleague ? assignmentOn(colleague.id, ownShift?.date) : undefined;
  const canSubmit = Boolean(ownShift && colleague && swappable(ownShift, target));

  const query = search.trim().toLowerCase();
  const listed = colleagues
    .filter(person => person.id === colleagueId || swappable(ownShift, assignmentOn(person.id, ownShift?.date)))
    .filter(person => [person.name, person.department, person.role].some(value => value.toLowerCase().includes(query)))
    .sort((first, second) => {
      const otherPool = (person: Colleague) => Number(assignmentOn(person.id, ownShift?.date)?.pool !== ownShift?.pool);
      return otherPool(first) - otherPool(second) || first.name.localeCompare(second.name);
    });

  const month = browsedMonth ?? (ownShift?.date ?? toIsoDate(new Date())).slice(0, 7);
  const moveMonth = (amount: number) => {
    const [year, number] = month.split('-').map(Number);
    setBrowsedMonth(new Date(Date.UTC(year, number - 1 + amount, 1)).toISOString().slice(0, 7));
  };
  const gridStart = startOfIsoWeek(`${month}-01`);
  const cells = Array.from({ length: 42 }, (_, index) => addIsoDays(gridStart, index));
  const weeks = cells[35].startsWith(month) ? 42 : cells[28].startsWith(month) ? 35 : 28;

  const selectDate = (date: string) => {
    setSelectedDate(date);
    setBrowsedMonth(null);
    setError('');
    setNotice('');
  };

  const saveDraft = () => {
    setError('');
    try {
      localStorage.setItem(draftKey, JSON.stringify({ date: ownShift?.date ?? '', colleagueId, justification } satisfies SwapDraft));
      setNotice('Draft saved in this browser. It has not been sent.');
    } catch {
      setNotice('');
      setError('This browser could not save the draft.');
    }
  };

  const submit = async () => {
    if (submitting || !ownShift || !colleague || !swappable(ownShift, target)) return;
    setSubmitting(true);
    setError('');
    setNotice('');
    try {
      await onSubmitSwap({
        ownShiftAlias: ownShift.shift,
        ownDate: ownShift.date,
        preferredShift: target.shift!,
        colleagueStaffId: colleague.id,
        justification: justification.trim() || `Requested shift swap with ${colleague.name}.`,
      });
      try { localStorage.removeItem(draftKey); } catch { /* storage is unavailable, so there is no draft to remove */ }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to submit shift swap.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-8">
      <div>
        <p className="mb-1.5 flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-widest text-blue-800"><ArrowRightLeft size={14} />Swap Protocol</p>
        <h2 className="mb-2 text-3xl font-extrabold tracking-tight text-slate-950">Shift Swap Request</h2>
        <p className="max-w-2xl text-sm leading-relaxed text-slate-600">Exchange a shift with a colleague who works on the same day. Your supervisor reviews the request first, then a hospital admin gives final approval.</p>
      </div>

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
        <div className="space-y-6 lg:col-span-4">
          <section className="space-y-4 rounded-2xl border border-slate-100 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <StepTitle step={1}>Your Shift</StepTitle>
              {upcomingShifts.length > 0 && <span className="rounded-full border border-teal-100 bg-teal-50 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-teal-700">{upcomingShifts.length} upcoming</span>}
            </div>
            <div className={cn('space-y-3', showAll && 'max-h-80 overflow-y-auto')}>
              {(showAll ? upcomingShifts : [ownShift, ...upcomingShifts.filter(shift => shift !== ownShift)].slice(0, VISIBLE_SHIFTS))
                .filter(Boolean)
                .sort((first, second) => first.date.localeCompare(second.date))
                .map(shift => <button key={shift.id} type="button" aria-pressed={shift === ownShift} onClick={() => selectDate(shift.date)}
                  className={cn('block w-full rounded-xl border p-3.5 text-left transition-colors', shift === ownShift ? 'border-blue-600 bg-blue-50/30' : 'border-slate-100 hover:border-slate-300')}>
                  <span className="block text-[10px] font-bold uppercase text-slate-400">{formatDay(shift.date)}</span>
                  <span className="mt-0.5 block text-xs font-extrabold text-slate-900">{shift.label}</span>
                  {shift.time && <span className="mt-1 block text-[11px] text-slate-500">{shift.time}</span>}
                </button>)}
              {!upcomingShifts.length && <p className="text-xs text-slate-500">{loading ? 'Loading your roster...' : 'You have no upcoming rostered shifts to swap.'}</p>}
            </div>
            {pendingSwapCount > 0 && <p className="text-[11px] text-slate-500">{pendingSwapCount} {pendingSwapCount === 1 ? 'shift is' : 'shifts are'} hidden because a swap is already pending.</p>}
            {upcomingShifts.length > VISIBLE_SHIFTS && <button type="button" aria-expanded={showAll} onClick={() => setShowAll(previous => !previous)} className="w-full py-1 text-center text-xs font-bold text-slate-600 hover:text-blue-700">{showAll ? 'Show Less' : 'View All Upcoming'}</button>}
          </section>

          <section className="space-y-4 rounded-2xl border border-slate-100 bg-white p-5 shadow-sm">
            <StepTitle step={2}>Colleague</StepTitle>
            <div className="relative">
              <Search size={16} className="absolute left-3 top-2.5 text-slate-400" />
              <input type="search" aria-label="Search colleagues" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search by name, department, or role..." className="w-full rounded-xl border border-slate-200/60 bg-slate-50 py-2 pl-9 pr-4 text-xs font-medium focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600" />
            </div>
            <div className="max-h-72 space-y-3 overflow-y-auto">
              {listed.map(person => {
                const assignment = assignmentOn(person.id, ownShift?.date);
                const isSelected = person.id === colleagueId;
                return <button key={person.id} type="button" aria-pressed={isSelected} onClick={() => { setColleagueId(person.id); setError(''); setNotice(''); }}
                  className={cn('flex w-full items-center gap-3 rounded-xl border p-3 text-left transition-colors', isSelected ? 'border-blue-600 bg-blue-50/30' : 'border-slate-100 hover:border-slate-300')}>
                  <Avatar colleague={person} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-bold text-slate-900">{person.name}</span>
                    <span className="block truncate text-[10px] text-slate-500">{[person.department, person.role].filter(Boolean).join(' • ')}</span>
                    <span className="mt-0.5 block text-[10px] font-semibold text-blue-700">{swappable(ownShift, assignment) ? describe(assignment) : 'No shift to swap on this day'}</span>
                  </span>
                  {isSelected && <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-blue-100 text-blue-800"><Check size={14} /></span>}
                </button>;
              })}
              {!listed.length && ownShift && <p className="py-4 text-center text-xs text-slate-500">{query ? 'No matching colleagues.' : `No colleagues have a shift to swap on ${formatDay(ownShift.date)}.`}</p>}
            </div>
          </section>
        </div>

        <div className="min-w-0 space-y-6 lg:col-span-8">
          <section className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm sm:p-6">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <StepTitle step={3}>Target Shift</StepTitle>
                <p className="text-[11px] font-medium text-slate-500">{colleague ? `Select the shift you want to take from ${colleague.name}` : 'Select a colleague to see their shifts'}</p>
              </div>
              <div className="flex items-center gap-3">
                <button type="button" aria-label="Previous month" onClick={() => moveMonth(-1)} className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-50"><ChevronLeft size={14} /></button>
                <span aria-live="polite" className="whitespace-nowrap text-xs font-extrabold text-slate-800">{formatDay(`${month}-01`, { month: 'long', year: 'numeric' })}</span>
                <button type="button" aria-label="Next month" onClick={() => moveMonth(1)} className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-50"><ChevronRight size={14} /></button>
              </div>
            </div>

            <div className="overflow-x-auto rounded-2xl border border-slate-100">
              <div className="min-w-[560px]">
                <div className="grid grid-cols-7 border-b border-slate-100 bg-slate-50/50 py-2.5 text-center text-[10px] font-extrabold text-slate-400">
                  {['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'].map(day => <span key={day}>{day}</span>)}
                </div>
                <div className="grid grid-cols-7 gap-1 p-2">
                  {cells.slice(0, weeks).map(date => {
                    const inMonth = date.startsWith(month);
                    const own = inMonth ? shiftByDate.get(date) : undefined;
                    const theirs = inMonth && colleague ? assignmentOn(colleague.id, date) : undefined;
                    const theirShift = theirs?.shift && activeShiftAliases.has(theirs.shift) ? theirs : undefined;
                    const available = swappable(own, theirs);
                    const isSelected = inMonth && date === ownShift?.date;
                    return <button key={date} type="button" disabled={!available} aria-pressed={isSelected} onClick={() => selectDate(date)}
                      aria-label={[formatDay(date), own && `you: ${own.label}`, theirShift && `${colleague!.name}: ${describe(theirShift)}`].filter(Boolean).join(', ')}
                      title={[own && `You: ${own.label}`, theirShift && `${colleague!.name}: ${describe(theirShift)}`].filter(Boolean).join('\n') || undefined}
                      className={cn('relative flex min-h-[68px] flex-col gap-1 rounded-xl border p-1.5 text-left transition-colors disabled:cursor-default',
                        isSelected ? 'border-blue-400 bg-blue-50 ring-1 ring-blue-400' : available ? 'border-slate-300 hover:border-blue-500' : 'border-transparent')}>
                      <span className={cn('text-[11px] font-bold', inMonth ? 'text-slate-500' : 'text-slate-300')}>{Number(date.slice(8))}</span>
                      {own && <span className="truncate px-1 text-[9px] font-bold text-slate-600">{shiftName(own.shift)}</span>}
                      {theirShift && <span className={cn('truncate rounded px-1 py-0.5 text-[9px] font-bold', isSelected && available ? 'bg-blue-600 text-white' : available ? 'bg-blue-50 text-blue-700' : 'bg-slate-50 text-slate-400')}>{shiftName(theirShift.shift!)}</span>}
                      {isSelected && <span aria-hidden="true" className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-blue-600" />}
                    </button>;
                  })}
                </div>
              </div>
            </div>
            <p className="mt-2 text-[11px] text-slate-500">Grey text is your shift. The highlighted label is your colleague's. You can select outlined days.</p>

            <div className="mt-5 flex flex-col items-center justify-between gap-4 rounded-2xl border border-slate-100 bg-slate-50 p-4 sm:flex-row">
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-100 text-blue-800"><ArrowRightLeft size={18} /></span>
                <div className="min-w-0"><p className="text-[10px] font-extrabold uppercase text-slate-400">Your Shift</p><p className="text-xs font-bold text-slate-800">{ownShift ? `${formatDay(ownShift.date)}, ${ownShift.label}` : 'No shift selected'}</p></div>
              </div>
              <span className="rotate-90 rounded-full border border-slate-200/50 bg-white p-1.5 text-slate-500 sm:rotate-0"><ArrowRight size={16} /></span>
              <div className="flex min-w-0 items-center gap-3 sm:text-right">
                <div className="min-w-0"><p className="text-[10px] font-extrabold uppercase text-slate-400">Colleague's Shift</p><p className="text-xs font-bold text-slate-800">{!colleague ? 'No colleague selected' : ownShift && swappable(ownShift, target) ? `${formatDay(ownShift.date)}, ${describe(target)}` : 'No shift to swap on this day'}</p></div>
                {colleague && <Avatar key={colleague.id} colleague={colleague} />}
              </div>
            </div>
            {canSubmit && target?.pool !== ownShift?.pool && <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-medium text-amber-800">You work in different pools on this day. The swap exchanges your pools as well as your shifts.</p>}
          </section>

          <section className="space-y-4 rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
            <StepTitle step={4}>Justification</StepTitle>
            <div>
              <textarea rows={3} aria-label="Justification" maxLength={JUSTIFICATION_LIMIT} value={justification} onChange={event => setJustification(event.target.value)} placeholder="Briefly explain the reason for this swap request (optional)..." className="w-full rounded-xl border border-slate-200/60 bg-slate-50 px-4 py-3 text-xs font-medium focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600" />
              <p className="text-right text-[10px] font-bold text-slate-400">{justification.length} / {JUSTIFICATION_LIMIT} characters</p>
            </div>
            {error && <p role="alert" className="rounded-xl border border-red-100 bg-red-50 p-3 text-xs font-medium text-red-700">{error}</p>}
            {notice && <p role="status" className="rounded-xl border border-blue-100 bg-blue-50 p-3 text-xs font-medium text-blue-800">{notice}</p>}
            <div className="flex flex-wrap justify-end gap-3 border-t border-slate-100 pt-4">
              <button type="button" disabled={submitting || (!colleague && !justification.trim())} onClick={saveDraft} className="rounded-xl border border-slate-200 px-5 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50">Save as Draft</button>
              <button type="button" disabled={submitting || !canSubmit} onClick={submit} className="rounded-xl bg-blue-600 px-7 py-2.5 text-xs font-bold text-white shadow-md shadow-blue-600/10 hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50">{submitting ? 'Sending...' : 'Submit Request'}</button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
