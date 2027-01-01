import logger from '../config/logger';
import prisma from '../models/prisma';
import { triggerProcess, getProcessState, registerSchedulingCompletionHook } from './schedulingProcessManager';

// Pool-scoped dirty rostering: per organization, the set of ResourcePool ids touched by
// changes since they were last rostered. A run re-rosters only the groups that contain those
// pools (department + ward group, merged where staff are shared) and merges the result into
// the stored roster for just those pools; every other group keeps its roster.
// A change that touches no pool (e.g. staff with no pool) starts no run.
// (Approved shift swaps don't trigger a run: they are applied straight to the stored roster, see rosterSwap.ts.)
const dirtyPools = new Map<number, Set<string>>();
let starting = false;
let activeRun: { organizationId: number; poolIds: string[] } | null = null;

/** Pool ids in a staff member's pool_assignments JSON. */
export function staffPoolIds(member: { pool_assignments?: unknown } | null | undefined): string[] {
  const assignments = (member?.pool_assignments as Array<{ pool_id?: unknown }>) || [];
  return Array.isArray(assignments)
    ? assignments.flatMap(a => (typeof a?.pool_id === 'string' && a.pool_id ? [a.pool_id] : []))
    : [];
}

/** Mark these pools as needing a re-roster. No pools → nothing to do. */
export function markSchedulingDirty(organizationId: number, poolIds: Iterable<string | null | undefined>): void {
  const ids = [...poolIds].filter((id): id is string => typeof id === 'string' && id.length > 0);
  if (ids.length === 0) return;
  const set = dirtyPools.get(organizationId) ?? new Set<string>();
  ids.forEach(id => set.add(id));
  dirtyPools.set(organizationId, set);
}

/** Mark the pools of every staff member on these contracts (contract changes). */
export async function markContractStaffDirty(organizationId: number, contractIds: string[]): Promise<void> {
  if (contractIds.length === 0) return;
  const members = await prisma.staff.findMany({
    where: { organization_id: organizationId, contract_id: { in: contractIds } },
    select: { pool_assignments: true },
  });
  markSchedulingDirty(organizationId, members.flatMap(staffPoolIds));
}

/** Pending dirty pools per organization (for tests and diagnostics). */
export function getDirtyPools(): Record<number, string[]> {
  return Object.fromEntries([...dirtyPools.entries()].map(([org, set]) => [org, [...set].sort()]));
}

function restore(organizationId: number, poolIds: string[]) {
  markSchedulingDirty(organizationId, poolIds);
}

export async function startIfDue(): Promise<void> {
  if (starting || getProcessState().running) return;

  const dueEntry = [...dirtyPools.entries()].find(([, set]) => set.size > 0);
  if (!dueEntry) return;
  const [organizationId, set] = dueEntry;
  const poolIds = [...set].sort();
  // Take the pools now: changes that arrive during the run are collected for the next one.
  dirtyPools.delete(organizationId);
  activeRun = { organizationId, poolIds };
  starting = true;
  logger.info(`Auto-triggering rostering for organization ${organizationId}, pools ${poolIds.join(', ')}`);

  try {
    const result = await triggerProcess(organizationId, { triggerDate: new Date(), poolIds });
    if (!result.success) {
      activeRun = null;
      if (result.message === 'Process is still running') {
        restore(organizationId, poolIds);
        logger.warn(`Auto-trigger: rostering for organization ${organizationId} did not start; pools kept for retry`);
      } else {
        // e.g. no group with enough dynamic staff: retrying the same pools would fail the same way.
        logger.warn(`Auto-trigger: nothing to roster for organization ${organizationId}, pools ${poolIds.join(', ')}: ${result.message}`);
      }
    }
  } catch (err) {
    activeRun = null;
    restore(organizationId, poolIds);
    throw err;
  } finally {
    starting = false;
  }
}

// Called by schedulingProcessManager when a run fully completes or fails.
// A failed run puts its pools back so the next tick retries them.
export function onSchedulingComplete(organizationId: number, success: boolean): void {
  const completed = activeRun;
  activeRun = null;
  logger.info(`Rostering run for organization ${organizationId} finished (success=${success})`);
  if (completed?.organizationId === organizationId && !success) restore(organizationId, completed.poolIds);
  void startIfDue().catch(err => logger.error('Follow-up rostering trigger failed', err));
}

// Checks every `intervalMs` (default 10s) as a safety net in case the completion hook
// misses anything or changes arrive while no run is in progress.
export function startSchedulingAutoTrigger(intervalMs = 10000): void {
  registerSchedulingCompletionHook(onSchedulingComplete);

  setInterval(() => {
    startIfDue().catch(err => logger.error('Rostering auto-trigger tick failed', err));
  }, intervalMs);

  logger.info(`Rostering auto-trigger started, pool-scoped (checks every ${intervalMs / 1000}s)`);
}
