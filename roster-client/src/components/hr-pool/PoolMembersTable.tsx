import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import type { ServerPoolEmployee } from '../../services/api-pools';
import type { ServerPoolRosteringByDate } from '../../services/api-rosterings';

type Props = {
  employees: ServerPoolEmployee[];
  schedule: ServerPoolRosteringByDate | null;
  weekDates: string[];
  weekLabel: string;
  loading: boolean;
  error: string | null;
  canPrevWeek: boolean;
  canNextWeek: boolean;
  onChangeWeek: (days: number) => void;
  resolveShiftDisplayName: (key: string) => string;
  resolveShiftTime: (key: string, name: string) => string;
  onOpenProfile?: (employeeId: string, dateIso: string, shiftKey: string) => void;
};

const pageSize = 10;
const normalizeId = (id: string) => id.trim().replace(/^#/, '');

export function PoolMembersTable({
  employees, schedule, weekDates, weekLabel, loading, error,
  canPrevWeek, canNextWeek, onChangeWeek, resolveShiftDisplayName,
  resolveShiftTime, onOpenProfile,
}: Props) {
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const filtered = useMemo(() => {
    const search = query.trim().toLowerCase();
    return employees.filter(member => [member.name, member.staff_id, member.role]
      .some(value => String(value ?? '').toLowerCase().includes(search)));
  }, [employees, query]);
  const assignments = useMemo(() => {
    const byDate = new Map<string, Map<string, string[]>>();
    for (const date of weekDates) {
      const byEmployee = new Map<string, string[]>();
      for (const [shift, ids] of Object.entries(schedule?.[date] ?? {})) {
        for (const id of ids) {
          const key = normalizeId(id);
          const shifts = byEmployee.get(key) ?? [];
          if (!shifts.includes(shift)) shifts.push(shift);
          byEmployee.set(key, shifts);
        }
      }
      byDate.set(date, byEmployee);
    }
    return byDate;
  }, [schedule, weekDates]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const offset = (currentPage - 1) * pageSize;
  const dateFormat = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: '2-digit', timeZone: 'UTC' });

  return (
    <section className="w-full min-w-0 bg-white rounded-2xl p-6 border border-slate-200 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
        <h3 className="text-lg font-bold">Active Resources <span className="text-xs text-slate-500">{employees.length} People Assigned</span></h3>
        <div className="flex items-center gap-3">
          <button type="button" aria-label="Previous member roster week" disabled={!canPrevWeek} onClick={() => onChangeWeek(-7)} className="p-2 rounded-lg hover:bg-slate-50 disabled:opacity-40"><ChevronLeft size={16} /></button>
          <span className="text-sm font-bold">Shifts for {weekLabel}</span>
          <button type="button" aria-label="Next member roster week" disabled={!canNextWeek} onClick={() => onChangeWeek(7)} className="p-2 rounded-lg hover:bg-slate-50 disabled:opacity-40"><ChevronRight size={16} /></button>
        </div>
      </div>
      <p className="text-xs text-slate-500 mb-4">Assignments in this pool only. No shift assigned does not indicate leave or a day off.</p>
      <div className="relative mb-4">
        <Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
        <input aria-label="Search pool members" placeholder="Search by name, staff ID, or role..." value={query} onChange={event => { setQuery(event.target.value); setPage(1); }} className="w-full pl-10 pr-4 py-3 rounded-xl border border-slate-200 text-sm" />
      </div>
      {loading && <p role="status" className="text-sm text-slate-500 mb-4">Loading member shifts...</p>}
      {!loading && error && <p role="alert" className="text-sm text-red-700 mb-4">{error}</p>}
      <div className="overflow-auto max-h-[36rem]">
        <table aria-label="Pool members weekly shifts" className="w-full min-w-[1050px] text-left text-sm border-collapse">
          <thead className="sticky top-0 bg-slate-50 text-xs text-slate-500">
            <tr>
              <th scope="col" className="p-3">Staff member</th>
              <th scope="col" className="p-3">Role</th>
              <th scope="col" className="p-3">Contract</th>
              {weekDates.map(date => <th scope="col" key={date} className="p-3 whitespace-nowrap">{dateFormat.format(new Date(`${date}T12:00:00Z`))}</th>)}
              <th scope="col" className="p-3">Profile</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {filtered.slice(offset, offset + pageSize).map(member => {
              const employeeId = normalizeId(member.staff_id);
              const firstDate = !loading && !error ? weekDates.find(date => assignments.get(date)?.has(employeeId)) : undefined;
              const firstShift = firstDate ? assignments.get(firstDate)?.get(employeeId)?.[0] : undefined;
              return (
                <tr key={member.staff_id} className="hover:bg-slate-50">
                  <th scope="row" className="p-3 font-normal">
                    <p className="font-bold text-slate-900">{member.name}</p>
                    <p className="text-xs text-slate-500">{member.staff_id}</p>
                  </th>
                  <td className="p-3">{member.role ?? 'Not recorded'}</td>
                  <td className="p-3"><span className={`px-2 py-1 rounded-lg text-xs font-bold ${member.contract_type === 'STATIC' ? 'bg-teal-50 text-teal-700' : 'bg-blue-50 text-blue-700'}`}>{member.contract_type ?? 'Not recorded'}</span></td>
                  {weekDates.map(date => {
                    const shifts = assignments.get(date)?.get(employeeId) ?? [];
                    return (
                      <td key={date} className="p-3">
                        {loading ? <span className="text-xs text-slate-400">Loading...</span> : error ? <span className="text-xs text-red-700">Unavailable</span> : shifts.length > 0 ? (
                          <div className="space-y-2">{shifts.map(shift => {
                            const name = resolveShiftDisplayName(shift);
                            const time = resolveShiftTime(shift, name);
                            return <div key={shift}><span className="font-semibold text-blue-700">{name}</span>{time && <p className="text-xs text-slate-500 whitespace-nowrap">{time}</p>}</div>;
                          })}</div>
                        ) : <span className="text-xs text-slate-500">{schedule?.[date] ? 'No shift assigned' : 'No roster data'}</span>}
                      </td>
                    );
                  })}
                  <td className="p-3"><button type="button" disabled={!onOpenProfile} aria-label={`View profile for ${member.name}`} onClick={() => onOpenProfile?.(employeeId, firstDate ?? weekDates[0], firstShift ?? '')} className="text-blue-700 font-bold whitespace-nowrap hover:underline disabled:opacity-40">View profile</button></td>
                </tr>
              );
            })}
            {filtered.length === 0 && <tr><td colSpan={11} className="p-8 text-center text-slate-500">{employees.length === 0 ? 'No members assigned to this pool.' : 'No members match your search.'}</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 mt-4 text-sm text-slate-500">
        <span>{filtered.length === 0 ? '0 members' : `${offset + 1}-${Math.min(offset + pageSize, filtered.length)} of ${filtered.length} members`}</span>
        <div className="flex items-center gap-3">
          <button type="button" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)} className="px-3 py-2 rounded-lg border border-slate-200 disabled:opacity-40">Previous members</button>
          <span>Page {currentPage} of {pageCount}</span>
          <button type="button" disabled={currentPage === pageCount} onClick={() => setPage(currentPage + 1)} className="px-3 py-2 rounded-lg border border-slate-200 disabled:opacity-40">Next members</button>
        </div>
      </div>
    </section>
  );
}
