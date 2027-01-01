/**
 * Runs a staff-to-bed allocation on the new solver (`WS /matching/`, WEBSOCKET_URL_MATCHING) and
 * saves the answer as PatientAllocation rows, which later runs send back as `previous`.
 */
import { randomUUID } from 'crypto';
import WebSocket from 'ws';
import prisma from '../models/prisma';
import { parseAppDateTime } from '../config/appTime';
import { AllocationError, AllocationInput, prepareAllocationPayloads, solverDateTime } from './allocationPayloadPreparer';
import { queueBedAssignmentSync } from './bedAssignmentSync';

export const ALLOCATION_TIMEOUT_MS = 120_000;

export type SolverAllocation = {
  status: string;
  assignments: Array<{ start: string; end: string; assignments: Record<string, string> }>;
};

/** Send one request, wait for the single answer the solver sends before it closes. */
export function requestAllocation(payload: unknown, url: string, timeoutMs = ALLOCATION_TIMEOUT_MS): Promise<SolverAllocation> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const ws = new WebSocket(url);
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { ws.close(); } catch { /* already closed */ }
      fn();
    };
    const timer = setTimeout(() => finish(() => reject(new AllocationError(504, `The solver did not answer within ${Math.round(timeoutMs / 1000)}s`))), timeoutMs);
    ws.on('open', () => ws.send(JSON.stringify(payload)));
    ws.on('message', raw => finish(() => {
      let message: any;
      try { message = JSON.parse(raw.toString()); } catch {
        return reject(new AllocationError(502, 'The solver sent a reply that is not JSON'));
      }
      if (message?.status !== 'completed') return reject(new AllocationError(502, `Solver error: ${message?.message ?? 'unknown error'}`));
      try {
        resolve(typeof message.result === 'string' ? JSON.parse(message.result) : message.result);
      } catch {
        reject(new AllocationError(502, 'The solver result is not valid JSON'));
      }
    }));
    ws.on('error', err => finish(() => reject(new AllocationError(502, `Cannot reach the solver: ${err.message}`))));
    ws.on('close', () => finish(() => reject(new AllocationError(502, 'The solver closed the connection without a result'))));
  });
}

/** Solver blocks ({bed: staff}) -> one row per (block, staff member) with that member's beds. */
export function allocationRows(result: SolverAllocation) {
  const rows: Array<{ staff_id: string; start_at: Date; end_at: Date; bed_ids: string[] }> = [];
  for (const block of result.assignments ?? []) {
    const byStaff = new Map<string, string[]>();
    for (const [bedId, staffId] of Object.entries(block.assignments ?? {})) {
      if (!byStaff.has(staffId)) byStaff.set(staffId, []);
      byStaff.get(staffId)!.push(bedId);
    }
    const start_at = parseAppDateTime(block.start); // solver times are naive wall clock in APP_TIMEZONE
    const end_at = parseAppDateTime(block.end);
    for (const [staff_id, bed_ids] of byStaff) rows.push({ staff_id, start_at, end_at, bed_ids: bed_ids.sort() });
  }
  return rows;
}

/**
 * Build every group's payload (department + ward), send them to the solver one at a time and save each
 * answer under its group. Groups with problems, or that the solver rejects, are reported, not fatal.
 */
let running = false;
/** One allocation run at a time for the whole server (manual and automatic). */
export const isAllocationRunning = () => running;

export async function runAllocation(organizationId: number, input: AllocationInput) {
  const url = process.env.WEBSOCKET_URL_MATCHING;
  if (!url) throw new AllocationError(503, 'Bed allocation is not configured: set WEBSOCKET_URL_MATCHING');
  if (running) throw new AllocationError(409, 'A bed allocation run is already in progress; try again shortly');
  running = true;
  try {
    return await runAllocationGroups(organizationId, input, url);
  } finally {
    running = false;
  }
}

async function runAllocationGroups(organizationId: number, input: AllocationInput, url: string) {
  const start = input.at ?? new Date();
  const { prepared, skipped, unmatched } = await prepareAllocationPayloads(organizationId, { ...input, at: start });

  const results = [];
  const failed: Array<{ group: string; name: string; error: string }> = [];
  for (const group of prepared) {
    const { key, name } = group.summary.group;
    if (group.summary.problems.length) {
      skipped.push({ group: key, name, reason: `The solver cannot allocate this: ${group.summary.problems.map(p => `${p.start}-${p.end} ${p.problem}${p.beds ? ` (${p.beds.join(', ')})` : ''}`).join('; ')}` });
      continue;
    }
    let result: SolverAllocation;
    try {
      result = await requestAllocation(group.payload, url);
    } catch (err) {
      if (!(err instanceof AllocationError)) throw err;
      failed.push({ group: key, name, error: err.message });
      continue;
    }
    const rows = allocationRows(result);
    const runId = randomUUID();
    // A new run replaces what earlier runs planned for this group for the time it covers.
    const windowEnd = new Date(Math.max(start.getTime(), ...rows.map(r => r.end_at.getTime())));
    await prisma.$transaction([
      prisma.patientAllocation.deleteMany({
        where: { organization_id: organizationId, scope: key, end_at: { gt: start }, start_at: { lt: windowEnd } },
      }),
      prisma.patientAllocation.createMany({
        data: rows.map(r => ({ ...r, organization_id: organizationId, run_id: runId, scope: key })),
      }),
    ]);
    queueBedAssignmentSync(organizationId); // beds show the new plan for staff already PRESENT
    results.push({
      run_id: runId,
      status: result.status,
      group: group.summary.group,
      blocks: (result.assignments ?? []).map(b => ({ start: b.start, end: b.end, beds: b.assignments })),
      by_staff: groupByStaff(rows),
      warnings: group.summary.warnings,
    });
  }
  return { start: solverDateTime(start), results, skipped, failed, unmatched };
}

function groupByStaff(rows: Array<{ staff_id: string; start_at: Date; end_at: Date; bed_ids: string[] }>) {
  const out: Record<string, Array<{ start: string; end: string; beds: string[] }>> = {};
  for (const r of [...rows].sort((a, b) => a.start_at.getTime() - b.start_at.getTime())) {
    (out[r.staff_id] ??= []).push({ start: solverDateTime(r.start_at), end: solverDateTime(r.end_at), beds: r.bed_ids });
  }
  return out;
}

/** Saved allocation blocks overlapping [from, to), of every group or of the given ones. */
export async function listAllocations(organizationId: number, scopes: string[] | null, from: Date, to: Date) {
  const rows = await prisma.patientAllocation.findMany({
    where: { organization_id: organizationId, ...(scopes ? { scope: { in: scopes } } : {}), start_at: { lt: to }, end_at: { gt: from } },
    orderBy: [{ start_at: 'asc' }, { staff_id: 'asc' }],
  });
  return rows.map(r => ({
    run_id: r.run_id,
    group: r.scope,
    staff_id: r.staff_id,
    start: solverDateTime(r.start_at),
    end: solverDateTime(r.end_at),
    beds: r.bed_ids,
  }));
}
