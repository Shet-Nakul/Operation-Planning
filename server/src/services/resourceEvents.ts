import type { Request } from 'express';
import { markAllocationDirty, marksForEvents } from './allocationAutoTrigger';
import type { Prisma } from '@prisma/client';
import { parseAppDateTime } from '../config/appTime';

// Change history for renewable (physical) resource pools and their units: one row per change, written in the
// same transaction as the change itself, so a change is never saved without its event.

export const RESOURCE_EVENT_TYPES = [
  'POOL_CREATED',
  'POOL_UPDATED',
  'POOL_CAPACITY_CHANGED',
  'POOL_HOURS_UPDATED',
  'POOL_RESERVATION_CREATED',
  'POOL_RESERVATION_DELETED',
  'UNIT_CREATED',
  'UNIT_UPDATED',
  'UNIT_REMOVED',
  'UNIT_FIELDS_REMAPPED',
  'UNIT_RESERVATION_CREATED',
  'UNIT_RESERVATION_UPDATED',
  'UNIT_RESERVATION_DELETED',
] as const;
export type ResourceEventType = (typeof RESOURCE_EVENT_TYPES)[number];

export type FieldChange = { from: unknown; to: unknown };
export type ResourceEventInput = {
  organization_id: number;
  pool_id: string; // RenewableResourcePool.pool_id
  unit_id?: string | null; // ResourceUnit.unit_id; null for a pool-level event
  event_type: ResourceEventType;
  changes?: Record<string, FieldChange>;
  details?: Record<string, unknown>;
  reason?: string | null;
};

type Db = Pick<Prisma.TransactionClient, 'resourceEvent'>;

const json = (value: unknown) => JSON.stringify(value ?? null);

/** `{key: {from, to}}` for every key whose value differs (deep, JSON-wise). `fields` is diffed per custom field. */
export function diffValues(before: Record<string, unknown>, after: Record<string, unknown>, keys: string[]): Record<string, FieldChange> {
  const changes: Record<string, FieldChange> = {};
  for (const key of keys) {
    if (!(key in after)) continue;
    const from = before[key] ?? null;
    const to = after[key] ?? null;
    if (key === 'fields' && from && to && typeof from === 'object' && typeof to === 'object') {
      const a = from as Record<string, unknown>;
      const b = to as Record<string, unknown>;
      for (const field of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (json(a[field]) !== json(b[field])) changes[`fields.${field}`] = { from: a[field] ?? null, to: b[field] ?? null };
      }
      continue;
    }
    const norm = (value: unknown) => (value instanceof Date ? value.toISOString() : value);
    if (json(norm(from)) !== json(norm(to))) changes[key] = { from: norm(from), to: norm(to) };
  }
  return changes;
}

export function actorId(req: Request): number | null {
  const id = (req as any).user?.id;
  return typeof id === 'number' ? id : null;
}

/** Writes the events (no-op for an empty list). Call inside the transaction that makes the change. */
export async function recordResourceEvents(db: Db, req: Request, events: ResourceEventInput[], options: { markAllocation?: boolean } = {}): Promise<void> {
  const rows = events
    .filter(event => event.event_type !== 'UNIT_UPDATED' && event.event_type !== 'POOL_UPDATED' && event.event_type !== 'UNIT_FIELDS_REMAPPED'
      || Object.keys(event.changes ?? {}).length > 0)
    .map(event => ({
      organization_id: event.organization_id,
      pool_id: event.pool_id,
      unit_id: event.unit_id ?? null,
      event_type: event.event_type,
      changes: (event.changes ?? {}) as Prisma.InputJsonValue,
      details: (event.details ?? {}) as Prisma.InputJsonValue,
      reason: event.reason ?? null,
      actor_user_id: actorId(req),
    }));
  if (rows.length) {
    await db.resourceEvent.createMany({ data: rows });
    if (options.markAllocation === false) return; // e.g. bed assignments written by the allocation itself
    // Re-run bed allocation for the department + ward of every changed pool (allocationAutoTrigger).
    const byOrg = new Map<number, typeof events>();
    for (const event of events.filter(e => rows.some(r => r.pool_id === e.pool_id && r.event_type === e.event_type))) {
      byOrg.set(event.organization_id, [...(byOrg.get(event.organization_id) ?? []), event]);
    }
    for (const [organizationId, list] of byOrg) markAllocationDirty(organizationId, marksForEvents(list));
  }
}

export class EventQueryError extends Error {}

/**
 * Date range for event queries. `from`/`to` are either a day (YYYY-MM-DD, whole day in APP_TIMEZONE, `to` inclusive)
 * or a date-time (no offset = APP_TIMEZONE wall-clock time).
 */
export function eventRange(from?: unknown, to?: unknown): { gte?: Date; lt?: Date; lte?: Date } {
  const range: { gte?: Date; lt?: Date; lte?: Date } = {};
  const day = /^\d{4}-\d{2}-\d{2}$/;
  const parse = (value: unknown, name: string): Date => {
    if (typeof value !== 'string' || !value.trim()) throw new EventQueryError(`${name} must be a date (YYYY-MM-DD) or date-time`);
    const date = parseAppDateTime(value);
    if (Number.isNaN(date.getTime())) throw new EventQueryError(`${name} must be a date (YYYY-MM-DD) or date-time`);
    return date;
  };
  if (from !== undefined) range.gte = parse(from, 'from');
  if (to !== undefined) {
    if (typeof to === 'string' && day.test(to)) {
      const next = new Date(`${to}T00:00:00Z`);
      next.setUTCDate(next.getUTCDate() + 1);
      range.lt = parse(next.toISOString().slice(0, 10), 'to');
    } else {
      range.lte = parse(to, 'to');
    }
  }
  if (range.gte && ((range.lt && range.gte >= range.lt) || (range.lte && range.gte > range.lte))) {
    throw new EventQueryError('from must be on or before to');
  }
  return range;
}
