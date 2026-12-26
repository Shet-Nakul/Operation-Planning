import logger from '../config/logger';
import { triggerProcess, getProcessState, registerSchedulingCompletionHook } from './schedulingProcessManager';

// Per-organization count of pending changes (Contract/Staff/ResourcePool create-update-delete)
// that have arrived since the last completed rostering run.
const dirtyCounters = new Map<number, number>();
// (Approved shift swaps don't trigger a run: they are applied straight to the stored roster, see rosterSwap.ts.)
let starting = false;
let activeRun: { organizationId: number; dirtyCount: number } | null = null;

export function markSchedulingDirty(organizationId: number): void {
  dirtyCounters.set(organizationId, (dirtyCounters.get(organizationId) || 0) + 1);
}

async function startIfDue(): Promise<void> {
  if (starting || getProcessState().running) return;

  const dueEntry = [...dirtyCounters.entries()].find(([, count]) => count > 0);
  if (!dueEntry) return;
  const [organizationId, dirtyCount] = dueEntry;
  activeRun = { organizationId, dirtyCount };
  starting = true;
  logger.info(`Auto-triggering rostering for organization ${organizationId}`, { dirtyCount });

  try {
    const result = await triggerProcess(organizationId, { triggerDate: new Date() });
    if (!result.success) {
      activeRun = null;
      logger.warn(`Auto-trigger: rostering for organization ${organizationId} did not start; retained for retry: ${result.message}`);
    }
  } finally {
    starting = false;
  }
}

// Called by schedulingProcessManager when a run fully completes or fails.
// Consume only changes included in a successful run; retain failures for the next tick.
function onSchedulingComplete(organizationId: number, success: boolean): void {
  const completed = activeRun;
  activeRun = null;
  logger.info(`Rostering run for organization ${organizationId} finished (success=${success})`);
  if (!success || completed?.organizationId !== organizationId) return;
  dirtyCounters.set(organizationId, Math.max(0, (dirtyCounters.get(organizationId) || 0) - completed.dirtyCount));
  void startIfDue().catch(err => logger.error('Follow-up rostering trigger failed', err));
}

// Checks every `intervalMs` (default 10s) as a safety net in case the completion hook
// misses anything or changes arrive while no run is in progress.
export function startSchedulingAutoTrigger(intervalMs = 10000): void {
  registerSchedulingCompletionHook(onSchedulingComplete);

  setInterval(() => {
    startIfDue().catch(err => logger.error('Rostering auto-trigger tick failed', err));
  }, intervalMs);

  logger.info(`Rostering auto-trigger started (checks every ${intervalMs / 1000}s)`);
}
