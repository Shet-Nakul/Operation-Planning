import { apiFetch } from './api-core';

export type PoolResourceStatus = { resource_id: string; name: string; status: string; current_state: string };
export type RenewablePool = { pool_id: string; pool_name: string; resource_type: string };
export type RenewablePoolDetail = {
  pool_id: string;
  units: Array<{ unit_id: string; variant: string; status: string; current_status: string; status_till: string | null }>;
};

export function getPoolResourceStatuses(poolId: string): Promise<PoolResourceStatus[]> {
  return apiFetch(`/api/pools/${encodeURIComponent(poolId)}/resources`);
}

export function getRenewablePools(orgId: number): Promise<RenewablePool[]> {
  return apiFetch(`/api/resources/pools?orgId=${encodeURIComponent(String(orgId))}`);
}

export function getRenewablePoolDetail(poolId: string): Promise<RenewablePoolDetail> {
  return apiFetch(`/api/resources/pools/${encodeURIComponent(poolId)}`);
}
