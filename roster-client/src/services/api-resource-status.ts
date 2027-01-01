import { apiFetch } from './api-core';

export type PoolResourceStatus = { resource_id: string; name: string; status: string; current_state: string };
export type RenewableResourceType = 'BED' | 'EQUIPMENT' | 'ROOM' | 'DEVICE' | 'VEHICLE';
export type Weekday = 'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday' | 'saturday' | 'sunday';
export type RenewableWeeklyTemplate = Partial<Record<Weekday, { hours: Array<[string, string]> }>>;
export type WeeklyBlockBooking = { type: 'weekly'; day: Weekday; start: string; end: string; reason?: string };
export type DateRangeBlockBooking = { type: 'date_range'; from: string; to: string; reason?: string };
export type BlockBooking = WeeklyBlockBooking | DateRangeBlockBooking;

export type RenewablePool = {
  pool_id: string;
  pool_name: string;
  resource_type: string;
  department: string | null;
  location: string | null;
  total_capacity: number;
  unit_count: number;
  resources: string[];
  in_use: number;
  available: number;
  in_maintenance: number;
  utilization_rate: number;
  status: string;
  weekly_template: RenewableWeeklyTemplate;
  metadata: { unit_prefix?: string; notes?: string } | null;
};
export type RenewableUnit = {
  unit_id: string;
  variant: string;
  status: string;
  current_status: string;
  status_till: string | null;
  block_bookings: BlockBooking[];
};
export type RenewablePoolDetail = RenewablePool & { units: RenewableUnit[] };

export type CreateRenewablePoolBody = {
  organization_id: number;
  pool_name: string;
  resource_type: RenewableResourceType;
  department?: string;
  location?: string;
  total_capacity: number;
  unit_prefix?: string;
  weekly_template?: RenewableWeeklyTemplate;
  metadata?: { notes: string };
};
export type UpdateRenewableUnitBody = { status?: string; status_till?: string | null; block_bookings?: BlockBooking[] };

export function getPoolResourceStatuses(poolId: string): Promise<PoolResourceStatus[]> {
  return apiFetch(`/api/pools/${encodeURIComponent(poolId)}/resources`);
}

export function getRenewablePools(orgId: number): Promise<RenewablePool[]> {
  return apiFetch(`/api/resources/pools?orgId=${encodeURIComponent(String(orgId))}`);
}

export function getRenewablePoolDetail(poolId: string): Promise<RenewablePoolDetail> {
  return apiFetch(`/api/resources/pools/${encodeURIComponent(poolId)}`);
}

export function createRenewablePool(body: CreateRenewablePoolBody): Promise<{ pool_id: string }> {
  return apiFetch('/api/resources/pools', { method: 'POST', body: JSON.stringify(body) });
}

export function updateRenewablePoolHours(poolId: string, weekly_template: RenewableWeeklyTemplate): Promise<unknown> {
  return apiFetch(`/api/resources/pools/${encodeURIComponent(poolId)}/weekly_template`, { method: 'PUT', body: JSON.stringify({ weekly_template }) });
}

export function addRenewableUnits(poolId: string, units: Array<{ unit_id: string; variant: string }>): Promise<unknown> {
  return apiFetch(`/api/resources/pools/${encodeURIComponent(poolId)}/units`, { method: 'POST', body: JSON.stringify({ units }) });
}

export function updateRenewableUnit(unitId: string, body: UpdateRenewableUnitBody): Promise<unknown> {
  return apiFetch(`/api/resources/units/${encodeURIComponent(unitId)}`, { method: 'PATCH', body: JSON.stringify(body) });
}
