import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle, CalendarDays, Check, CheckCircle2, ChevronLeft, ChevronRight, CircleDashed,
  ClipboardCheck, History, Loader2, RefreshCw, Search, Users, X, XCircle,
} from 'lucide-react';
import { useAppStore } from '../../context/AppStoreContext';
import { ApiError, readAuthSession } from '../../services/api-core';
import { getPoolById, type ServerPoolDetailResponse } from '../../services/api-pools';
import { getCatalogShifts, type ServerShift } from '../../services/api-catalogs';
import { getAllRosterings, type ServerPoolRosteringByDate } from '../../services/api-rosterings';
import {
  attendanceLocalDate, createAttendance, deleteAttendance, getAttendance, updateAttendance,
  type AttendanceStatus, type ServerAttendance,
} from '../../services/api-attendance';
import {
  addDaysIso, buildRegister, mergePoolRosterings, normalizeStaffId, startOfWeekIso, summarizeRegister,
  type RegisterRow,
} from '../../lib/attendanceRegister';
import { cn } from '../../lib/utils';
import { ConfirmDialog, useConfirm } from '../ui/ConfirmDialog';
import CatalogSelect from '../ui/CatalogSelect';

type Props = { poolId: string; onBack: () => void; onBackToPools: () => void };
type Tab = 'register' | 'history';
type StatusFilter = 'ALL' | AttendanceStatus | 'UNMARKED';

const HISTORY_PAGE_SIZE = 15;
const longDate = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const shortDate = new Intl.DateTimeFormat(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'short' });
const timestamp = new Intl.DateTimeFormat(undefined, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
const toDate = (iso: string) => {
  const [year, month, day] = iso.split('-').map(Number);
  return new Date(year, month - 1, day);
};
const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map(part => part[0] ?? '').join('').toUpperCase();
const rowKey = (staffId: string, date: string, shiftId: number) => `${staffId}|${date}|${shiftId}`;
const errorText = (reason: unknown, fallback: string) => (reason instanceof Error ? reason.message : fallback);

function useToday() {
  const [today, setToday] = useState(attendanceLocalDate);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      clearTimeout(timer);
      const now = new Date();
      setToday(attendanceLocalDate(now));
      timer = setTimeout(refresh, new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - now.getTime() + 50);
    };
    refresh();
    window.addEventListener('focus', refresh);
    return () => { clearTimeout(timer); window.removeEventListener('focus', refresh); };
  }, []);
  return today;
}

function StatusBadge({ status }: { status?: AttendanceStatus }) {
  if (status === 'PRESENT') return <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-700 ring-1 ring-emerald-200"><CheckCircle2 size={13} />Present</span>;
  if (status === 'ABSENT') return <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-50 px-2.5 py-1 text-xs font-bold text-rose-700 ring-1 ring-rose-200"><XCircle size={13} />Absent</span>;
  return <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-500 ring-1 ring-slate-200"><CircleDashed size={13} />Not marked</span>;
}

function Metric({ label, value, hint, tone, icon: Icon }: { label: string; value: number | string; hint?: string; tone: string; icon: typeof Users }) {
  return <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
    <div className="flex items-center justify-between">
      <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">{label}</p>
      <span className={cn('flex h-8 w-8 items-center justify-center rounded-lg', tone)}><Icon size={16} /></span>
    </div>
    <p className="mt-3 text-3xl font-extrabold text-slate-900">{value}</p>
    {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
  </div>;
}

export function PoolAttendance({ poolId, onBack, onBackToPools }: Props) {
  const { pushToast, activeOrgId } = useAppStore();
  const today = useToday();
  const user = readAuthSession().user;
  const canWrite = user?.role === 'ADMIN' || ['*', 'write:*', 'write:attendance', 'manage:attendance'].some(permission => user?.permissions?.includes(permission));

  const [tab, setTab] = useState<Tab>('register');
  const [detail, setDetail] = useState<ServerPoolDetailResponse | null>(null);
  const [shifts, setShifts] = useState<ServerShift[]>([]);
  const [schedule, setSchedule] = useState<ServerPoolRosteringByDate>({});
  const [baseLoading, setBaseLoading] = useState(true);
  const [baseError, setBaseError] = useState('');
  const [reloadTick, setReloadTick] = useState(0);

  const [selectedDate, setSelectedDate] = useState(today);
  const [weekRecords, setWeekRecords] = useState<ServerAttendance[]>([]);
  const [recordsLoading, setRecordsLoading] = useState(true);
  const [recordsError, setRecordsError] = useState('');
  const [saving, setSaving] = useState<Set<string>>(new Set());
  const [pendingChange, setPendingChange] = useState<{ row: RegisterRow; status: AttendanceStatus; date: string; shift: string } | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');

  const poolStaffIds = useMemo(
    () => new Set((detail?.employees ?? []).map(employee => normalizeStaffId(employee.staff_id))),
    [detail],
  );

  useEffect(() => {
    let cancelled = false;
    setBaseLoading(true);
    setBaseError('');
    Promise.all([getPoolById(poolId), getCatalogShifts({ orgId: activeOrgId })])
      .then(async ([pool, catalog]) => {
        const rows = await getAllRosterings({ orgId: pool.organization_id }).catch(() => []);
        if (cancelled) return;
        setDetail(pool);
        setShifts(Array.isArray(catalog) ? catalog : []);
        setSchedule(mergePoolRosterings(rows, poolId));
      })
      .catch(reason => { if (!cancelled) setBaseError(errorText(reason, 'Unable to load this pool.')); })
      .finally(() => { if (!cancelled) setBaseLoading(false); });
    return () => { cancelled = true; };
  }, [activeOrgId, poolId, reloadTick]);

  const weekStart = startOfWeekIso(selectedDate);
  const weekDates = useMemo(() => Array.from({ length: 7 }, (_, index) => addDaysIso(weekStart, index)), [weekStart]);
  const weekEnd = weekDates[6] < today ? weekDates[6] : today;

  const loadWeekRecords = useCallback(async () => {
    if (!detail || weekStart > today) { setWeekRecords([]); setRecordsLoading(false); return; }
    setRecordsLoading(true);
    setRecordsError('');
    try {
      const records = await getAttendance({ from: weekStart, to: weekEnd });
      setWeekRecords(records.filter(record => poolStaffIds.has(normalizeStaffId(record.staff_id))));
    } catch (reason) {
      setWeekRecords([]);
      setRecordsError(errorText(reason, 'Unable to load attendance.'));
    } finally {
      setRecordsLoading(false);
    }
  }, [detail, poolStaffIds, today, weekEnd, weekStart]);

  useEffect(() => { void loadWeekRecords(); }, [loadWeekRecords]);

  const registerFor = useCallback((date: string) => buildRegister(
    schedule[date],
    shifts,
    detail?.employees ?? [],
    weekRecords.filter(record => record.date === date),
  ), [detail, schedule, shifts, weekRecords]);

  const groups = useMemo(() => registerFor(selectedDate), [registerFor, selectedDate]);
  const summary = useMemo(() => summarizeRegister(groups), [groups]);
  const rate = summary.present + summary.absent > 0 ? Math.round((summary.present / (summary.present + summary.absent)) * 100) : null;

  const visibleGroups = useMemo(() => {
    const query = search.trim().toLowerCase();
    return groups.map(group => ({
      ...group,
      rows: group.rows.filter(row => {
        const matchesQuery = !query || [row.name, row.staffId, row.role].some(value => String(value ?? '').toLowerCase().includes(query));
        const status = row.record?.status ?? 'UNMARKED';
        return matchesQuery && (statusFilter === 'ALL' || status === statusFilter);
      }),
    })).filter(group => group.rows.length > 0);
  }, [groups, search, statusFilter]);

  const saveRow = async (row: RegisterRow, status: AttendanceStatus): Promise<boolean> => {
    if (!canWrite || !row.markable || row.shiftId === null || selectedDate > today) return false;
    if (row.record?.status === status) return true;
    const key = rowKey(row.staffId, selectedDate, row.shiftId);
    setSaving(previous => new Set(previous).add(key));
    try {
      const saved = row.record
        ? await updateAttendance(row.record.id, { status })
        : await createAttendance({ staff_id: row.staffId, shift_id: row.shiftId, date: selectedDate, status });
      setWeekRecords(previous => [saved, ...previous.filter(item => item.id !== saved.id)]);
      return true;
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 409) {
        await loadWeekRecords();
        pushToast({ message: `${row.name} was already marked by someone else. The register has been refreshed.`, variant: 'error' });
      } else {
        pushToast({ message: `Could not save attendance for ${row.name}: ${errorText(reason, 'Unknown error')}`, variant: 'error' });
      }
      return false;
    } finally {
      setSaving(previous => { const next = new Set(previous); next.delete(key); return next; });
    }
  };

  const markRemainingPresent = async (rows: RegisterRow[]) => {
    const pending = rows.filter(row => row.markable && !row.record);
    let saved = 0;
    for (const row of pending) if (await saveRow(row, 'PRESENT')) saved += 1;
    if (saved > 0) pushToast(`${saved} staff member${saved === 1 ? '' : 's'} marked present.`);
  };

  const moveDate = (days: number) => {
    const next = addDaysIso(selectedDate, days);
    if (next <= today) setSelectedDate(next);
  };

  const poolName = detail?.pool_name ?? poolId;

  return <div className="mx-auto max-w-7xl space-y-6 pb-20">
    <header className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
      <div>
        <nav aria-label="Breadcrumb" className="mb-2 flex items-center gap-2 text-sm text-slate-500">
          <button type="button" onClick={onBackToPools} className="hover:text-blue-700">Resource Pools</button>
          <ChevronRight size={12} />
          <button type="button" onClick={onBack} className="hover:text-blue-700">{poolName}</button>
          <ChevronRight size={12} />
          <span className="font-bold text-blue-700">Attendance</span>
        </nav>
        <h1 className="text-3xl font-extrabold tracking-tight text-slate-900">Attendance</h1>
        <p className="mt-1 text-sm text-slate-500">Record who reported for their rostered shifts in {poolName}, and review past attendance.</p>
      </div>
      <div className="flex items-center gap-3">
        <button type="button" onClick={onBack} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50"><ChevronLeft size={16} />Back to pool</button>
        <div role="tablist" aria-label="Attendance views" className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1">
          {([['register', 'Daily register', ClipboardCheck], ['history', 'History', History]] as const).map(([value, label, Icon]) =>
            <button key={value} type="button" role="tab" aria-selected={tab === value} onClick={() => setTab(value)}
              className={cn('inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-bold transition-colors', tab === value ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-500 hover:text-slate-700')}>
              <Icon size={15} />{label}
            </button>)}
        </div>
      </div>
    </header>

    {baseError && <div role="alert" className="flex items-center justify-between gap-4 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
      <span className="flex items-center gap-2"><AlertCircle size={16} />{baseError}</span>
      <button type="button" onClick={() => setReloadTick(value => value + 1)} className="font-bold underline">Try again</button>
    </div>}
    {!canWrite && <p className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">You have view-only access to attendance.</p>}

    {baseLoading ? <div className="flex items-center justify-center gap-3 rounded-2xl border border-slate-200 bg-white p-16 text-sm text-slate-500"><Loader2 size={18} className="animate-spin" />Loading attendance…</div>
      : detail && tab === 'register' ? <>
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-blue-50 text-blue-700"><CalendarDays size={20} /></span>
              <div>
                <p className="text-lg font-extrabold text-slate-900">{longDate.format(toDate(selectedDate))}</p>
                <p className="text-xs font-semibold text-slate-500">{selectedDate === today ? 'Today' : 'Past day'}</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button type="button" aria-label="Previous day" onClick={() => moveDate(-1)} className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50"><ChevronLeft size={16} /></button>
              <input type="date" aria-label="Attendance date" value={selectedDate} max={today}
                onChange={event => { if (event.target.value && event.target.value <= today) setSelectedDate(event.target.value); }}
                className="h-10 rounded-lg border border-slate-200 px-3 text-sm font-semibold text-slate-700" />
              <button type="button" aria-label="Next day" disabled={selectedDate >= today} onClick={() => moveDate(1)} className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 disabled:opacity-40"><ChevronRight size={16} /></button>
              <button type="button" disabled={selectedDate === today} onClick={() => setSelectedDate(today)} className="h-10 rounded-lg bg-blue-700 px-4 text-sm font-bold text-white hover:bg-blue-800 disabled:opacity-40">Today</button>
            </div>
          </div>
          <div className="mt-5 grid grid-cols-7 gap-2">
            {weekDates.map(date => {
              const future = date > today;
              const daySummary = future ? null : summarizeRegister(registerFor(date));
              const selected = date === selectedDate;
              return <button key={date} type="button" disabled={future} aria-pressed={selected} aria-label={`Show attendance for ${date}`} onClick={() => setSelectedDate(date)}
                className={cn('rounded-xl border px-2 py-3 text-center transition-colors',
                  future ? 'cursor-not-allowed border-dashed border-slate-200 bg-slate-50/60 text-slate-300'
                    : date === today ? 'border-blue-200 bg-blue-50 text-blue-800 hover:bg-blue-100'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50',
                  selected && 'border-blue-600 ring-2 ring-blue-600/30')}>
                <span className="block text-[10px] font-bold uppercase tracking-wider opacity-80">{date === today ? 'Today' : weekday.format(toDate(date))}</span>
                <span className="mt-0.5 block text-lg font-extrabold">{toDate(date).getDate()}</span>
                <span className="mt-1 block text-[10px] font-semibold text-slate-400">
                  {future ? 'Upcoming' : recordsLoading ? '…' : daySummary && daySummary.total > 0 ? `${daySummary.present + daySummary.absent}/${daySummary.total} marked` : 'No shifts'}
                </span>
              </button>;
            })}
          </div>
        </section>

        <section aria-label="Attendance summary" className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <Metric label="Rostered" value={summary.total} hint="Staff on shift this day" tone="bg-blue-50 text-blue-700" icon={Users} />
          <Metric label="Present" value={summary.present} hint={rate === null ? 'No attendance recorded yet' : `${rate}% attendance rate`} tone="bg-emerald-50 text-emerald-700" icon={CheckCircle2} />
          <Metric label="Absent" value={summary.absent} tone="bg-rose-50 text-rose-700" icon={XCircle} />
          <Metric label="Not marked" value={summary.unmarked} hint={summary.unmarked > 0 ? 'Awaiting attendance' : 'All recorded'} tone="bg-amber-50 text-amber-700" icon={CircleDashed} />
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
            <h2 className="text-base font-bold text-slate-900">Register</h2>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input aria-label="Search staff" placeholder="Search staff…" value={search} onChange={event => setSearch(event.target.value)} className="h-9 w-56 rounded-lg border border-slate-200 pl-9 pr-3 text-sm" />
              </div>
              <CatalogSelect
                ariaLabel="Filter by status"
                value={statusFilter}
                onChange={value => setStatusFilter(value as StatusFilter)}
                options={[
                  { value: 'ALL', label: 'All statuses' },
                  { value: 'UNMARKED', label: 'Not marked' },
                  { value: 'PRESENT', label: 'Present' },
                  { value: 'ABSENT', label: 'Absent' },
                ]}
                className="w-40"
              />
              <button type="button" aria-label="Refresh attendance" onClick={() => void loadWeekRecords()} className="rounded-lg border border-slate-200 p-2 text-slate-500 hover:bg-slate-50"><RefreshCw size={15} className={recordsLoading ? 'animate-spin' : ''} /></button>
            </div>
          </div>

          {recordsError && <p role="alert" className="mx-5 mt-4 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">Attendance could not be loaded: {recordsError}</p>}

          {groups.length === 0 ? <div className="px-5 py-16 text-center">
            <CalendarDays size={28} className="mx-auto mb-3 text-slate-300" />
            <p className="text-sm font-bold text-slate-700">No rostered shifts for this day</p>
            <p className="mt-1 text-xs text-slate-500">Attendance can be recorded once staff are rostered to this pool.</p>
          </div> : visibleGroups.length === 0 ? <p className="px-5 py-12 text-center text-sm text-slate-500">No staff match your filters.</p>
            : <div className="divide-y divide-slate-100">
              {visibleGroups.map(group => {
                const all = groups.find(item => item.key === group.key)?.rows ?? group.rows;
                const marked = all.filter(row => row.record).length;
                const remaining = all.filter(row => row.markable && !row.record).length;
                return <div key={group.key}>
                  <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50/70 px-5 py-3">
                    <div className="flex items-center gap-3">
                      {group.alias && <span className="flex h-7 min-w-7 items-center justify-center rounded-md bg-white px-1.5 text-xs font-black text-blue-700 ring-1 ring-slate-200">{group.alias}</span>}
                      <p className="text-sm font-bold text-slate-900">{group.label}</p>
                      {group.time && <p className="text-xs font-semibold text-slate-500">{group.time}</p>}
                      <span className="text-xs text-slate-400">· {marked}/{all.length} marked</span>
                    </div>
                    {canWrite && remaining > 0 && <button type="button" disabled={recordsLoading || Boolean(recordsError) || saving.size > 0} onClick={() => void markRemainingPresent(all)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-white px-3 py-1.5 text-xs font-bold text-emerald-700 hover:bg-emerald-50 disabled:opacity-50">
                      <Check size={14} />Mark remaining present ({remaining})
                    </button>}
                  </div>
                  <ul>
                    {group.rows.map(row => {
                      const busy = row.shiftId !== null && saving.has(rowKey(row.staffId, selectedDate, row.shiftId));
                      const disabled = !row.markable || busy || recordsLoading || Boolean(recordsError);
                      return <li key={`${group.key}-${row.staffId}`} className="flex flex-wrap items-center gap-4 px-5 py-3.5 hover:bg-slate-50/60">
                        <div className="flex min-w-0 flex-1 items-center gap-3">
                          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-blue-100 text-sm font-bold text-blue-700">{initials(row.name)}</span>
                          <div className="min-w-0">
                            <p className="truncate text-sm font-bold text-slate-900">{row.name}{!row.scheduled && <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-500">Not on roster</span>}</p>
                            <p className="truncate text-xs text-slate-500">{row.staffId}{row.role ? ` · ${row.role}` : ''}</p>
                          </div>
                        </div>
                        <div className="hidden w-48 text-xs text-slate-500 md:block">
                          {row.record ? <>Recorded by {row.record.updated_by_name || row.record.created_by_name || 'Unknown'}<br /><span className="text-slate-400">{timestamp.format(new Date(row.record.updated_at))}</span></>
                            : !row.markable ? 'Shift is not active in the catalog' : '—'}
                        </div>
                        <StatusBadge status={row.record?.status} />
                        {canWrite && <div role="group" aria-label={`Attendance for ${row.name}`} className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
                          {(['PRESENT', 'ABSENT'] as const).map(status => {
                            const active = row.record?.status === status;
                            return <button key={status} type="button" disabled={disabled} aria-pressed={active}
                              aria-label={`Mark ${row.name} ${status === 'PRESENT' ? 'present' : 'absent'}`}
                              onClick={() => {
                                if (row.record && !active) setPendingChange({ row, status, date: selectedDate, shift: group.label });
                                else void saveRow(row, status);
                              }}
                              className={cn('inline-flex w-24 items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-50',
                                active ? (status === 'PRESENT' ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white')
                                  : status === 'PRESENT' ? 'text-slate-600 hover:bg-emerald-50 hover:text-emerald-700' : 'text-slate-600 hover:bg-rose-50 hover:text-rose-700')}>
                              {busy ? <Loader2 size={13} className="animate-spin" /> : status === 'PRESENT' ? <Check size={13} /> : <X size={13} />}
                              {status === 'PRESENT' ? 'Present' : 'Absent'}
                            </button>;
                          })}
                        </div>}
                      </li>;
                    })}
                  </ul>
                </div>;
              })}
            </div>}
        </section>
      </> : detail && <AttendanceHistory poolStaffIds={poolStaffIds} today={today} shifts={shifts} canWrite={canWrite} onChanged={() => void loadWeekRecords()} onOpenDate={date => { setSelectedDate(date); setTab('register'); }} />}
    {pendingChange && <ConfirmDialog title="Change attendance?" confirmLabel="Confirm change"
      message={<>Change <span className="font-semibold">{pendingChange.row.name}</span> from {pendingChange.row.record?.status.toLowerCase()} to {pendingChange.status.toLowerCase()} for {pendingChange.shift} on {longDate.format(toDate(pendingChange.date))}?</>}
      onCancel={() => setPendingChange(null)} onConfirm={() => {
        setPendingChange(null);
        void saveRow(pendingChange.row, pendingChange.status);
      }} />}
  </div>;
}

function AttendanceHistory({ poolStaffIds, today, shifts, canWrite, onChanged, onOpenDate }: { poolStaffIds: Set<string>; today: string; shifts: ServerShift[]; canWrite: boolean; onChanged: () => void; onOpenDate: (date: string) => void }) {
  const [from, setFrom] = useState(() => addDaysIso(today, -29));
  const [to, setTo] = useState(today);
  const [status, setStatus] = useState<'ALL' | AttendanceStatus>('ALL');
  const [search, setSearch] = useState('');
  const [records, setRecords] = useState<ServerAttendance[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [tick, setTick] = useState(0);
  const [editing, setEditing] = useState<ServerAttendance | null>(null);
  const [editDate, setEditDate] = useState('');
  const [editShift, setEditShift] = useState('');
  const [editStatus, setEditStatus] = useState<AttendanceStatus>('PRESENT');
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState('');
  const [actionSuccess, setActionSuccess] = useState('');
  const editDialog = useRef<HTMLDialogElement>(null);
  const [confirm, confirmDialog] = useConfirm();

  useEffect(() => {
    if (editing && editDialog.current && !editDialog.current.open) editDialog.current.showModal();
  }, [editing]);

  const saveEdit = async () => {
    if (!editing || !editDate || editDate > today || !editShift || saving) return;
    setSaving(true); setActionError(''); setActionSuccess('');
    try {
      await updateAttendance(editing.id, { date: editDate, shift_id: Number(editShift), status: editStatus });
      setEditing(null); setActionSuccess('Attendance updated.'); setTick(value => value + 1); onChanged();
    } catch (reason) { setActionError(errorText(reason, 'Unable to update attendance.')); }
    finally { setSaving(false); }
  };
  const remove = async (record: ServerAttendance) => {
    if (!await confirm({ title: 'Delete attendance?', message: `Delete ${record.staff_name}'s ${record.shift_name} attendance on ${record.date}?`, confirmLabel: 'Delete', tone: 'danger' })) return;
    setSaving(true); setActionError(''); setActionSuccess('');
    try {
      await deleteAttendance(record.id);
      setActionSuccess('Attendance deleted.'); setTick(value => value + 1); onChanged();
    } catch (reason) { setActionError(errorText(reason, 'Unable to delete attendance.')); }
    finally { setSaving(false); }
  };

  useEffect(() => {
    if (!from || !to || from > to) return;
    let cancelled = false;
    setLoading(true);
    setError('');
    getAttendance({ from, to, ...(status === 'ALL' ? {} : { status }) })
      .then(rows => { if (!cancelled) { setRecords(rows.filter(row => poolStaffIds.has(normalizeStaffId(row.staff_id)))); setPage(1); } })
      .catch(reason => { if (!cancelled) { setRecords([]); setError(errorText(reason, 'Unable to load attendance history.')); } })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [from, poolStaffIds, status, tick, to]);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return query ? records.filter(row => [row.staff_name, row.staff_id, row.shift_name].some(value => String(value ?? '').toLowerCase().includes(query))) : records;
  }, [records, search]);
  const present = filtered.filter(row => row.status === 'PRESENT').length;
  const absent = filtered.length - present;
  const pageCount = Math.max(1, Math.ceil(filtered.length / HISTORY_PAGE_SIZE));
  const current = Math.min(page, pageCount);
  const rangeInvalid = Boolean(from && to && from > to);

  return <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
    {confirmDialog}
    {editing && <dialog ref={editDialog} aria-labelledby="edit-attendance-title" onCancel={event => { event.preventDefault(); if (!saving) { setEditing(null); setActionError(''); } }} className="m-auto w-[92vw] max-w-md rounded-2xl bg-white shadow-xl backdrop:bg-black/50">
      <div className="w-full max-w-md space-y-4 rounded-2xl bg-white p-6 shadow-xl">
        <h3 id="edit-attendance-title" className="text-lg font-bold">Edit attendance for {editing.staff_name}</h3>
        <label className="block text-sm font-semibold">Date<input type="date" max={today} value={editDate} onChange={event => setEditDate(event.target.value)} className="mt-1 block w-full rounded-lg border border-slate-200 p-2" /></label>
        <label className="block text-sm font-semibold">Shift<CatalogSelect
          value={editShift}
          onChange={setEditShift}
          options={[
            ...(!shifts.some(shift => shift.id === editing.shift_id) ? [{ value: String(editing.shift_id), label: `${editing.shift_name} (current)` }] : []),
            ...shifts.filter(shift => shift.id === editing.shift_id || String(shift.status ?? 'ACTIVE').toUpperCase() === 'ACTIVE').map(shift => ({
              value: String(shift.id),
              label: `${shift.name}${String(shift.status ?? 'ACTIVE').toUpperCase() === 'ACTIVE' ? '' : ' (inactive)'}`,
            })),
          ]}
          className="mt-1 w-full"
        /></label>
        <label className="block text-sm font-semibold">Status<CatalogSelect
          value={editStatus}
          onChange={value => setEditStatus(value as AttendanceStatus)}
          options={[{ value: 'PRESENT', label: 'Present' }, { value: 'ABSENT', label: 'Absent' }]}
          className="mt-1 w-full"
        /></label>
        {actionError && <p role="alert" className="text-sm text-rose-700">{actionError}</p>}
        <div className="flex justify-end gap-2"><button type="button" disabled={saving} onClick={() => { setEditing(null); setActionError(''); }} className="rounded-lg border px-4 py-2 text-sm">Cancel</button><button type="button" disabled={saving || !editDate || editDate > today} onClick={() => void saveEdit()} className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">Save changes</button></div>
      </div>
    </dialog>}
    {actionError && !editing && <p role="alert" className="mx-5 mt-4 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{actionError}</p>}
    {actionSuccess && <p role="status" className="mx-5 mt-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">{actionSuccess}</p>}
    <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-100 px-5 py-4">
      <div>
        <h2 className="text-base font-bold text-slate-900">Attendance history</h2>
        <p className="mt-1 text-xs text-slate-500">{loading ? 'Loading…' : `${filtered.length} record${filtered.length === 1 ? '' : 's'} · ${present} present · ${absent} absent`}</p>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">From
          <input type="date" value={from} max={to || today} onChange={event => setFrom(event.target.value)} className="mt-1 block h-9 rounded-lg border border-slate-200 px-3 text-sm font-medium normal-case tracking-normal text-slate-700" />
        </label>
        <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">To
          <input type="date" value={to} min={from} max={today} onChange={event => setTo(event.target.value)} className="mt-1 block h-9 rounded-lg border border-slate-200 px-3 text-sm font-medium normal-case tracking-normal text-slate-700" />
        </label>
        <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Status
          <CatalogSelect
            value={status}
            onChange={value => setStatus(value as 'ALL' | AttendanceStatus)}
            options={[{ value: 'ALL', label: 'All' }, { value: 'PRESENT', label: 'Present' }, { value: 'ABSENT', label: 'Absent' }]}
            className="mt-1 w-32"
          />
        </label>
        <div className="relative">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input aria-label="Search history" placeholder="Search staff or shift…" value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} className="h-9 w-56 rounded-lg border border-slate-200 pl-9 pr-3 text-sm" />
        </div>
        <button type="button" aria-label="Refresh history" onClick={() => setTick(value => value + 1)} className="h-9 rounded-lg border border-slate-200 px-2.5 text-slate-500 hover:bg-slate-50"><RefreshCw size={15} className={loading ? 'animate-spin' : ''} /></button>
      </div>
    </div>
    {rangeInvalid && <p role="alert" className="mx-5 mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">The start date must be on or before the end date.</p>}
    {error && <p role="alert" className="mx-5 mt-4 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
    <div className="overflow-x-auto">
      <table aria-label="Attendance history" className="w-full min-w-[820px] text-left text-sm">
        <thead><tr className="border-b border-slate-200 bg-slate-50/60 text-[11px] font-bold uppercase tracking-wider text-slate-500">
          <th scope="col" className="px-5 py-3">Date</th>
          <th scope="col" className="px-5 py-3">Staff member</th>
          <th scope="col" className="px-5 py-3">Shift</th>
          <th scope="col" className="px-5 py-3">Status</th>
          <th scope="col" className="px-5 py-3">Recorded by</th>
          <th scope="col" className="px-5 py-3">Last updated</th>
          {canWrite && <th scope="col" className="px-5 py-3">Actions</th>}
        </tr></thead>
        <tbody className="divide-y divide-slate-100">
          {!loading && filtered.slice((current - 1) * HISTORY_PAGE_SIZE, current * HISTORY_PAGE_SIZE).map(row => <tr key={row.id} className="hover:bg-slate-50/60">
            <td className="whitespace-nowrap px-5 py-3"><button type="button" onClick={() => onOpenDate(row.date)} className="font-semibold text-blue-700 hover:underline">{shortDate.format(toDate(row.date))}</button></td>
            <td className="px-5 py-3"><p className="font-bold text-slate-900">{row.staff_name}</p><p className="text-xs text-slate-500">{row.staff_id}</p></td>
            <td className="whitespace-nowrap px-5 py-3 text-slate-700">{row.shift_alias && <span className="mr-2 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-black text-blue-700">{row.shift_alias}</span>}{row.shift_name}</td>
            <td className="px-5 py-3"><StatusBadge status={row.status} /></td>
            <td className="px-5 py-3 text-slate-600">{row.updated_by_name || row.created_by_name || '—'}</td>
            <td className="whitespace-nowrap px-5 py-3 text-slate-500">{timestamp.format(new Date(row.updated_at))}</td>
            {canWrite && <td className="whitespace-nowrap px-5 py-3"><button type="button" disabled={saving} onClick={() => { setEditing(row); setEditDate(row.date); setEditShift(String(row.shift_id)); setEditStatus(row.status); setActionError(''); setActionSuccess(''); }} className="mr-3 font-semibold text-blue-700 hover:underline">Edit</button><button type="button" disabled={saving} onClick={() => void remove(row)} className="font-semibold text-rose-700 hover:underline">Delete</button></td>}
          </tr>)}
          {loading && <tr><td colSpan={canWrite ? 7 : 6} className="px-5 py-12 text-center text-slate-500"><Loader2 size={18} className="mx-auto animate-spin" /></td></tr>}
          {!loading && filtered.length === 0 && <tr><td colSpan={canWrite ? 7 : 6} className="px-5 py-14 text-center">
            <History size={26} className="mx-auto mb-3 text-slate-300" />
            <p className="text-sm font-bold text-slate-700">No attendance records</p>
            <p className="mt-1 text-xs text-slate-500">Try a different date range or filter.</p>
          </td></tr>}
        </tbody>
      </table>
    </div>
    <div className="flex items-center justify-between gap-3 border-t border-slate-100 px-5 py-3 text-xs text-slate-500">
      <span>{filtered.length ? `Showing ${(current - 1) * HISTORY_PAGE_SIZE + 1}–${Math.min(current * HISTORY_PAGE_SIZE, filtered.length)} of ${filtered.length}` : 'No records'}</span>
      <div className="flex items-center gap-2">
        <button type="button" aria-label="Previous history page" disabled={current <= 1} onClick={() => setPage(current - 1)} className="rounded-lg border border-slate-200 p-1.5 disabled:opacity-40"><ChevronLeft size={14} /></button>
        <span>Page {current} of {pageCount}</span>
        <button type="button" aria-label="Next history page" disabled={current >= pageCount} onClick={() => setPage(current + 1)} className="rounded-lg border border-slate-200 p-1.5 disabled:opacity-40"><ChevronRight size={14} /></button>
      </div>
    </div>
  </section>;
}
