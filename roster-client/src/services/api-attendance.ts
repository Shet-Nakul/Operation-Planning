import { apiFetch } from './api-core';

export type AttendanceStatus = 'PRESENT' | 'ABSENT';

export function attendanceLocalDate(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export type ServerAttendance = {
  id: string;
  organization_id: number;
  staff_id: string;
  staff_name: string;
  shift_id: number;
  shift_name: string;
  shift_alias: string | null;
  date: string;
  status: AttendanceStatus;
  created_by: number | null;
  created_by_name: string | null;
  updated_by: number | null;
  updated_by_name: string | null;
  created_at: string;
  updated_at: string;
};

export type AttendanceFilters = {
  staffId?: string;
  shiftId?: number;
  status?: AttendanceStatus;
  date?: string;
  from?: string;
  to?: string;
};

export type CreateAttendanceBody = {
  staff_id: string;
  shift_id: number;
  date: string;
  status: AttendanceStatus;
};

export type UpdateAttendanceBody = Partial<Pick<CreateAttendanceBody, 'shift_id' | 'date' | 'status'>>;

export async function getAttendance(filters: AttendanceFilters = {}): Promise<ServerAttendance[]> {
  const query = new URLSearchParams();
  if (filters.staffId) query.set('staffId', filters.staffId);
  if (typeof filters.shiftId === 'number') query.set('shiftId', String(filters.shiftId));
  if (filters.status) query.set('status', filters.status);
  if (filters.date) query.set('date', filters.date);
  if (filters.from) query.set('from', filters.from);
  if (filters.to) query.set('to', filters.to);

  const queryString = query.toString();
  const suffix = queryString ? `?${queryString}` : '';
  return apiFetch<ServerAttendance[]>(`/api/attendance${suffix}`, { method: 'GET' });
}

export function getAttendanceById(id: string): Promise<ServerAttendance> {
  return apiFetch<ServerAttendance>(`/api/attendance/${encodeURIComponent(id)}`, { method: 'GET' });
}

export function createAttendance(body: CreateAttendanceBody): Promise<ServerAttendance> {
  return apiFetch<ServerAttendance>('/api/attendance', { method: 'POST', body: JSON.stringify(body) });
}

export function updateAttendance(id: string, body: UpdateAttendanceBody): Promise<ServerAttendance> {
  return apiFetch<ServerAttendance>(`/api/attendance/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(body),
  });
}

export async function deleteAttendance(id: string): Promise<void> {
  await apiFetch<void>(`/api/attendance/${encodeURIComponent(id)}`, { method: 'DELETE' });
}
