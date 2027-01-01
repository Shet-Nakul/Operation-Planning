import { attendanceLocalDate, type ServerAttendance } from '../services/api-attendance';
import type { ServerShift } from '../services/api-catalogs';
import type { ServerPoolEmployee } from '../services/api-pools';
import type { ServerPoolRosteringByDate, ServerRosteringRow } from '../services/api-rosterings';

export const normalizeStaffId = (id: string) => String(id ?? '').trim().replace(/^#/, '');

function parseLocalIso(iso: string) {
  const [year, month, day] = iso.split('-').map(Number);
  return new Date(year, month - 1, day);
}

export function addDaysIso(iso: string, days: number) {
  const date = parseLocalIso(iso);
  return attendanceLocalDate(new Date(date.getFullYear(), date.getMonth(), date.getDate() + days));
}

export function startOfWeekIso(iso: string) {
  const date = parseLocalIso(iso);
  return addDaysIso(iso, -((date.getDay() + 6) % 7));
}

// Later roster runs overwrite earlier ones for the same date, matching how employee calendars are merged.
export function mergePoolRosterings(rows: ServerRosteringRow[], poolId: string): ServerPoolRosteringByDate {
  const ordered = [...rows].sort((first, second) =>
    (Date.parse(first.created_at || '') || 0) - (Date.parse(second.created_at || '') || 0) || first.id - second.id);
  const merged: ServerPoolRosteringByDate = {};
  for (const row of ordered) Object.assign(merged, row.pool_centric?.[poolId] ?? {});
  return merged;
}

const isActive = (shift: ServerShift) => String(shift.status ?? 'ACTIVE').toUpperCase() === 'ACTIVE';

export function resolveShift(key: string, shifts: ServerShift[]): ServerShift | undefined {
  const value = String(key ?? '').trim().toLowerCase();
  if (!value) return undefined;
  const ordered = [...shifts].sort((first, second) => Number(isActive(second)) - Number(isActive(first)));
  return ordered.find(shift => String(shift.alias ?? '').trim().toLowerCase() === value)
    ?? ordered.find(shift => shift.name.trim().toLowerCase() === value)
    ?? (value.length === 1 ? ordered.find(shift => shift.name.trim().toLowerCase().startsWith(value)) : undefined);
}

export type RegisterRow = {
  staffId: string;
  name: string;
  role: string | null;
  shiftId: number | null;
  record?: ServerAttendance;
  scheduled: boolean;
  markable: boolean;
};

export type RegisterGroup = {
  key: string;
  label: string;
  alias: string | null;
  time: string;
  sortTime: string;
  rows: RegisterRow[];
};

/** Rostered staff for one day grouped by shift, plus any recorded attendance that is not on the roster. */
export function buildRegister(
  day: Record<string, string[]> | undefined,
  shifts: ServerShift[],
  employees: ServerPoolEmployee[],
  records: ServerAttendance[],
): RegisterGroup[] {
  const employeeById = new Map(employees.map(employee => [normalizeStaffId(employee.staff_id), employee]));
  const groups = new Map<string, RegisterGroup>();
  const seen = new Set<string>();
  const groupFor = (key: string, init: () => Omit<RegisterGroup, 'key' | 'rows'>) => {
    let group = groups.get(key);
    if (!group) {
      group = { key, ...init(), rows: [] };
      groups.set(key, group);
    }
    return group;
  };
  const shiftGroup = (shift: ServerShift) => groupFor(`shift-${shift.id}`, () => ({
    label: shift.name,
    alias: shift.alias ?? null,
    time: shift.start_time && shift.end_time ? `${shift.start_time} – ${shift.end_time}` : '',
    sortTime: shift.start_time ?? '',
  }));
  const findRecord = (staffId: string, shiftId: number) =>
    records.find(record => normalizeStaffId(record.staff_id) === staffId && record.shift_id === shiftId);

  for (const [shiftKey, ids] of Object.entries(day ?? {})) {
    if (!Array.isArray(ids)) continue;
    const shift = resolveShift(shiftKey, shifts);
    const group = shift
      ? shiftGroup(shift)
      : groupFor(`key-${shiftKey}`, () => ({ label: shiftKey, alias: null, time: '', sortTime: '99' }));
    for (const rawId of ids) {
      const staffId = normalizeStaffId(String(rawId));
      if (!staffId || seen.has(`${staffId}|${group.key}`)) continue;
      seen.add(`${staffId}|${group.key}`);
      const record = shift ? findRecord(staffId, shift.id) : undefined;
      const employee = employeeById.get(staffId);
      group.rows.push({
        staffId,
        name: employee?.name ?? record?.staff_name ?? staffId,
        role: employee?.role ?? null,
        shiftId: shift?.id ?? null,
        record,
        scheduled: true,
        markable: Boolean(shift && (record || isActive(shift))),
      });
    }
  }

  for (const record of records) {
    const staffId = normalizeStaffId(record.staff_id);
    const shift = shifts.find(item => item.id === record.shift_id);
    const group = shift
      ? shiftGroup(shift)
      : groupFor(`shift-${record.shift_id}`, () => ({ label: record.shift_name, alias: record.shift_alias, time: '', sortTime: '99' }));
    if (seen.has(`${staffId}|${group.key}`)) continue;
    seen.add(`${staffId}|${group.key}`);
    const employee = employeeById.get(staffId);
    group.rows.push({
      staffId,
      name: employee?.name ?? record.staff_name,
      role: employee?.role ?? null,
      shiftId: record.shift_id,
      record,
      scheduled: false,
      markable: true,
    });
  }

  return [...groups.values()]
    .map(group => ({ ...group, rows: group.rows.sort((first, second) => first.name.localeCompare(second.name)) }))
    .sort((first, second) => first.sortTime.localeCompare(second.sortTime) || first.label.localeCompare(second.label));
}

export function summarizeRegister(groups: RegisterGroup[]) {
  const rows = groups.flatMap(group => group.rows);
  const present = rows.filter(row => row.record?.status === 'PRESENT').length;
  const absent = rows.filter(row => row.record?.status === 'ABSENT').length;
  return { total: rows.length, present, absent, unmarked: rows.length - present - absent };
}
