import { apiFetch } from './api-core';
import type { ServerStaff } from './api-staff';

export type StaffRequest = {
  /** Server-generated UUID. Treat as opaque: never parse it as a number or sort by it. */
  id: string;
  staff_id: string;
  staff_name: string;
  staff_department?: string;
  staff_designation?: string;
  request_category: 'LEAVE' | 'SHIFT';
  leave_type_key: string | null;
  leave_type_name: string | null;
  shift: string | null;
  start_date: string;
  end_date: string;
  reason: string | null;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  can_review: boolean;
  created_at: string;
  metadata?: StaffRequestMetadata | null;
};

export type EntitlementDeduction =
  | { applied: true; key: string; days: number; before: number; after: number }
  | { applied: false; key: string | null; days: number; reason: 'not-tracked' | 'not-applicable' };

export type StaffRequestMetadata = Record<string, any> & {
  entitlement_deduction?: EntitlementDeduction;
  /** Preferred shifts are approved by the server as soon as they are created. */
  auto_approved?: boolean;
  /** Set when a swap is finally approved: dates changed in the roster, and dates that have no roster yet. */
  roster_swap?: { applied_dates: string[]; not_rostered_dates: string[]; at: string };
};

export type RequestCatalogOption = {
  name: string;
  alias?: string;
  status?: string;
  entitlement_key?: string | null;
  effective_from?: string | null;
};

export function getStaffRequests(staffId?: string) {
  return apiFetch<StaffRequest[]>(`/api/staff-requests${staffId ? `?staffId=${encodeURIComponent(staffId)}` : ''}`);
}

export function createStaffRequest(body: {
  staff_id: string;
  request_category: 'LEAVE' | 'SHIFT';
  leave_type_key?: string;
  shift?: string;
  /** Preferred shifts only: which PreferredShifts balance to charge. */
  entitlement_key?: string;
  start_date: string;
  end_date: string;
  reason: string;
  swap?: { target_staff_id: string; preferred_shift: string };
}) {
  return apiFetch<StaffRequest>('/api/staff-requests', { method: 'POST', body: JSON.stringify(body) }).then(notifyRequestsChanged);
}

export function reviewStaffRequest(id: string, status: 'APPROVED' | 'REJECTED') {
  return apiFetch<StaffRequest>(`/api/staff-requests/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify({ status }) }).then(notifyRequestsChanged);
}

// The server only lets the original requester delete a request while it is still PENDING.
export function canDeleteStaffRequest(request: StaffRequest, userId: number | null | undefined) {
  return request.status === 'PENDING' && userId != null && request.metadata?.requested_by === userId;
}

export async function deleteStaffRequest(id: string) {
  await apiFetch<void>(`/api/staff-requests/${encodeURIComponent(id)}`, { method: 'DELETE' });
  window.dispatchEvent(new Event('staff-requests-changed'));
}

function notifyRequestsChanged(request: StaffRequest) {
  window.dispatchEvent(new Event('staff-requests-changed'));
  return request;
}

export function staffRequestStage(request: StaffRequest) {
  if (request.status === 'APPROVED' && request.metadata?.auto_approved) return 'Auto-approved';
  if (request.status !== 'PENDING') return request.status === 'APPROVED' ? 'Approved' : 'Rejected';
  return request.metadata?.swap && request.metadata.stage === 'ADMIN' ? 'Awaiting hospital admin' : 'Awaiting supervisor';
}

export function getSupervisorTeam() {
  return apiFetch<{ staff: ServerStaff[]; own_staff: ServerStaff[] }>('/api/staff-requests/team');
}

export async function getRequestCatalogs() {
  const [leaveTypes, shifts] = await Promise.all([
    apiFetch<RequestCatalogOption[]>('/api/catalogs/leave_types'),
    apiFetch<RequestCatalogOption[]>('/api/catalogs/shift'),
  ]);
  return {
    leaveTypes: leaveTypes.filter(option => !option.status || option.status === 'ACTIVE'),
    shifts: shifts.filter(option => (!option.status || option.status === 'ACTIVE') && option.alias && option.alias !== 'V'),
  };
}