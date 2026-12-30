/**
 * Re-runs bed allocation after resource changes. Every recorded resource event (pool / unit /
 * reservation create or update, see resourceEvents.ts) marks its bed pool dirty; when a pool moves to
 * another department or ward, its old department + ward is marked too, since that group just lost beds.
 * Every 10 s the trigger takes the organization's marks that have been quiet for SETTLE_MS (so the write's
 * transaction has committed and a burst of edits becomes one run), resolves them to department + ward
 * groups (buildAllocationGroups) and allocates only those groups, from now.
 * Nothing runs without WEBSOCKET_URL_MATCHING. A run that throws puts its marks back for the next tick;
 * groups the run skips (no roster, no occupied beds, problems) or the solver rejects are only logged.
 */
import logger from '../config/logger';
import prisma from '../models/prisma';
import { buildAllocationGroups } from './allocationPayloadPreparer';
import { isAllocationRunning, runAllocation } from './patientAllocation';

const TICK_MS = 10_000;
const SETTLE_MS = 3_000;

/**
 * A bed pool that changed, or the department + ward a pool moved away from: `department` / `wardId`
 * hold the old value when that one changed (undefined = unchanged, read from the pool).
 */
export type AllocationMark = { poolId: string } | { movedPool: string; department?: string | null; wardId?: number | null };
type Pending = { marks: Map<string, AllocationMark>; lastMarkedAt: number };

const pending = new Map<number, Pending>();
let ticking = false;
let timer: NodeJS.Timeout | null = null;

const markKey = (m: AllocationMark) =>
  'poolId' in m ? `pool:${m.poolId}` : `moved:${m.movedPool}|${m.department === undefined ? '=' : m.department ?? ''}|${m.wardId === undefined ? '=' : m.wardId ?? ''}`;

export function markAllocationDirty(organizationId: number, marks: AllocationMark[], now = Date.now()): void {
  if (!marks.length) return;
  const entry = pending.get(organizationId) ?? { marks: new Map(), lastMarkedAt: now };
  for (const m of marks) entry.marks.set(markKey(m), m);
  entry.lastMarkedAt = now;
  pending.set(organizationId, entry);
}

/** Marks for a batch of resource events: each event's pool, plus a moved pool's old department + ward. */
export function marksForEvents(events: Array<{ pool_id: string; event_type: string; changes?: Record<string, { from: unknown; to: unknown }> }>): AllocationMark[] {
  const marks: AllocationMark[] = [];
  for (const e of events) {
    marks.push({ poolId: e.pool_id });
    const ward = e.changes?.ward_id;
    const dept = e.changes?.department;
    if (e.event_type === 'POOL_UPDATED' && (ward || dept)) {
      marks.push({
        movedPool: e.pool_id,
        ...(dept ? { department: (dept.from as string | null) ?? null } : {}),
        ...(ward ? { wardId: (ward.from as number | null) ?? null } : {}),
      });
    }
  }
  return marks;
}

/** Group keys the marks belong to (only groups that exist now). */
export async function resolveGroups(organizationId: number, marks: AllocationMark[]): Promise<string[]> {
  const { groups } = await buildAllocationGroups(organizationId);
  const departments = await prisma.department.findMany({ where: { organization_id: organizationId }, select: { id: true, name: true } });
  const deptByName = new Map(departments.map(d => [d.name.trim().toLowerCase(), d.id]));
  const pools = await prisma.renewableResourcePool.findMany({ where: { organization_id: organizationId }, select: { pool_id: true, department: true, ward_id: true } });
  const poolById = new Map(pools.map(p => [p.pool_id, p]));
  const keys = new Set<string>();
  for (const m of marks) {
    if ('poolId' in m) {
      const g = groups.find(x => x.resourcePools.some(p => p.pool_id === m.poolId));
      if (g) keys.add(g.key);
      continue;
    }
    const pool = poolById.get(m.movedPool);
    const department = m.department !== undefined ? m.department : pool?.department ?? null;
    const wardId = m.wardId !== undefined ? m.wardId : pool?.ward_id ?? null;
    const departmentId = department ? deptByName.get(department.trim().toLowerCase()) ?? null : null;
    const key = `department:${departmentId ?? 'none'}|ward:${wardId ?? 'none'}`;
    if (groups.some(g => g.key === key)) keys.add(key);
  }
  return [...keys];
}

/** One tick: take the first organization whose marks have settled and allocate its groups. */
export async function allocationTick(now = Date.now()): Promise<void> {
  if (ticking || isAllocationRunning()) return;
  if (!process.env.WEBSOCKET_URL_MATCHING) { pending.clear(); return; }
  const ready = [...pending.entries()].find(([, p]) => now - p.lastMarkedAt >= SETTLE_MS);
  if (!ready) return;
  const [organizationId, entry] = ready;
  pending.delete(organizationId);
  ticking = true;
  const marks = [...entry.marks.values()];
  try {
    const groupKeys = await resolveGroups(organizationId, marks);
    if (!groupKeys.length) {
      logger.info('Bed allocation: changed pools are in no allocation group; nothing to run', { organizationId, marks: [...entry.marks.keys()] });
      return;
    }
    logger.info(`Auto-allocating beds for organization ${organizationId}, groups ${groupKeys.join(', ')}`);
    const result = await runAllocation(organizationId, { groupKeys });
    logger.info('Bed allocation finished', {
      organizationId,
      allocated: result.results.map(r => `${r.group.key} ${r.status}`),
      skipped: result.skipped,
      failed: result.failed,
    });
  } catch (err: any) {
    if (err?.status === 409 && /No allocation group/.test(err.message)) {
      logger.info('Bed allocation: no group to run', { organizationId });
    } else {
      // Put the marks back (keeping any newer ones) so the next tick retries.
      markAllocationDirty(organizationId, marks, entry.lastMarkedAt);
      logger.error('Bed allocation run failed; will retry', { organizationId, error: err?.message ?? String(err) });
    }
  } finally {
    ticking = false;
  }
}

export function startAllocationAutoTrigger(): void {
  if (timer) return;
  timer = setInterval(() => { allocationTick().catch(err => logger.error('Bed allocation tick failed', { error: String(err) })); }, TICK_MS);
  logger.info('Bed allocation auto-trigger started');
}

/** Test helpers. */
export const _pendingForTests = pending;
