import WebSocket from 'ws';
import prisma from '../models/prisma';
import logger from '../config/logger';
import { prepareSchedulePayload } from './schedulingPayloadPreparer';
import { appToday } from '../config/appTime';

export type SwapFeasibilityInput = { staffId: string; date: string; shift: string };

export class SwapFeasibilityError extends Error {
  constructor(public status: number, message: string, public details?: Record<string, unknown>) {
    super(message);
  }
}

const NON_WORKING_POOL = 'DayOff';
const NON_WORKING_SHIFTS = new Set(['O', 'V']);

/** Solver result: {candidate: {staff_id: {constraint: [is_hard, weight]}}} for the candidate and the requester. */
export type SolverSwapScore = Record<string, Record<string, Record<string, [boolean, number | null]>>>;

export function summarizeSwapScore(score: SolverSwapScore, requester: string) {
  return Object.entries(score).map(([candidate, byEmployee]) => {
    const describe = (employee: string) => {
      const violations = byEmployee?.[employee] ?? {};
      const hard = Object.entries(violations).filter(([, v]) => v?.[0] === true).map(([name, v]) => ({ name, weight: v?.[1] ?? null }));
      const soft = Object.entries(violations).filter(([, v]) => v?.[0] !== true).map(([name, v]) => ({ name, weight: v?.[1] ?? null }));
      return { hard_violations: hard, soft_violations: soft };
    };
    const forCandidate = describe(candidate);
    const forRequester = describe(requester);
    const softScore = [...forCandidate.soft_violations, ...forRequester.soft_violations].reduce((sum, v) => sum + (v.weight ?? 0), 0);
    return {
      staff_id: candidate,
      feasible: forCandidate.hard_violations.length === 0 && forRequester.hard_violations.length === 0,
      soft_penalty: softScore,
      candidate: forCandidate,
      requester: forRequester,
    };
  }).sort((a, b) => Number(b.feasible) - Number(a.feasible) || a.soft_penalty - b.soft_penalty || a.staff_id.localeCompare(b.staff_id));
}

/** Send one payload to the solver's swap-scoring WebSocket and wait for its single reply. */
export function requestSwapScore(payload: unknown, url: string, timeoutMs: number): Promise<SolverSwapScore> {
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
    const timer = setTimeout(() => finish(() => reject(new SwapFeasibilityError(504, `The solver did not answer within ${Math.round(timeoutMs / 1000)}s`))), timeoutMs);
    ws.on('open', () => ws.send(JSON.stringify(payload)));
    ws.on('message', raw => finish(() => {
      let message: any;
      try { message = JSON.parse(raw.toString()); } catch {
        return reject(new SwapFeasibilityError(502, 'The solver sent a reply that is not JSON'));
      }
      if (message?.status === 'completed') {
        try {
          resolve(typeof message.result === 'string' ? JSON.parse(message.result) : (message.result ?? {}));
        } catch {
          reject(new SwapFeasibilityError(502, 'The solver result is not valid JSON'));
        }
      } else {
        reject(new SwapFeasibilityError(502, `Solver error: ${message?.message ?? 'unknown error'}`));
      }
    }));
    // A refused connection can arrive as an AggregateError with an empty message; fall back to its code.
    ws.on('error', (err: any) => finish(() => reject(new SwapFeasibilityError(502,
      `Cannot reach the solver at ${url}: ${err?.message || err?.code || err?.errors?.[0]?.code || 'connection failed'}`))));
    ws.on('close', () => finish(() => reject(new SwapFeasibilityError(502, 'The solver closed the connection without a result'))));
  });
}

/**
 * Build the requester's group payload (department + ward grouping, merged by shared staff),
 * add swap_requests = [staff_id, date, shift] and ask the solver which colleagues could swap.
 */
export async function checkSwapFeasibility(organizationId: number, input: SwapFeasibilityInput) {
  const url = process.env.WEBSOCKET_URL_ROSTER_SWAP;
  if (!url) throw new SwapFeasibilityError(503, 'Swap feasibility is not configured: set WEBSOCKET_URL_ROSTER_SWAP');

  const staff = await prisma.staff.findFirst({ where: { organization_id: organizationId, staff_id: input.staffId } });
  if (!staff) throw new SwapFeasibilityError(404, 'staff_id must reference a staff member in this organization');
  const poolIds = ((staff.pool_assignments as Array<{ pool_id?: string }>) || []).flatMap(a => (a.pool_id ? [a.pool_id] : []));
  if (poolIds.length === 0) throw new SwapFeasibilityError(409, 'This staff member is not assigned to any pool, so there is no roster group to swap within');

  // The solver needs a planned day for every staff member on every day of the window, so the window is the
  // unbroken stretch of already-rostered days around the swap date (never before today).
  const window = await plannedWindow(organizationId, input.date);
  if (!window) {
    throw new SwapFeasibilityError(409, `There is no planned roster for ${input.staffId} on ${input.date} yet, so there is nothing to swap`);
  }
  const payloads = await prepareSchedulePayload(organizationId, {
    triggerDate: window.start, endDate: window.end, exactWindow: true, poolIds, keepSmallGroups: true,
  });
  const payload = payloads.find(p => p.employee_profiles?.[input.staffId]);
  if (!payload) {
    // The payload builder leaves out staff whose roles include none of their pools' primary_role.
    const pools = await prisma.resourcePool.findMany({ where: { organization_id: organizationId, pool_id: { in: poolIds } } });
    const roles = new Set((staff.roles as string[]) || []);
    if (!pools.some(pool => pool.primary_role && roles.has(pool.primary_role))) {
      throw new SwapFeasibilityError(409, `${input.staffId} cannot be rostered: none of their pools' roles (${pools.map(pool => `${pool.pool_id}: ${pool.primary_role ?? 'no role'}`).join(', ')}) is in their roles (${[...roles].join(', ') || 'none'})`);
    }
    throw new SwapFeasibilityError(409, "No roster group was built for this staff member's pools");
  }

  const current = payload.assigned_schedules?.[input.staffId]?.[input.date];
  if (!current) {
    throw new SwapFeasibilityError(409, `There is no planned roster for ${input.staffId} on ${input.date} yet, so there is nothing to swap`);
  }
  if (!current.pool || current.pool === NON_WORKING_POOL || NON_WORKING_SHIFTS.has(current.shift)) {
    throw new SwapFeasibilityError(409, `${input.staffId} is not working on ${input.date} (${current.shift}); a swap needs a rostered working shift`, { current_assignment: current });
  }
  if (current.shift === input.shift) {
    throw new SwapFeasibilityError(409, `${input.staffId} is already on shift ${input.shift} on ${input.date}`, { current_assignment: current });
  }

  const swapRequest = [input.staffId, input.date, input.shift];
  const solverPayload = { ...payload, swap_requests: swapRequest };
  const timeoutMs = Number(process.env.SWAP_FEASIBILITY_TIMEOUT_MS) || 120000;
  logger.info('Swap feasibility requested', { organizationId, swapRequest, pools: Object.keys(payload.pool_role_map ?? {}) });
  const feasibility = await requestSwapScore(solverPayload, url, timeoutMs);

  return {
    swap_request: swapRequest,
    current_assignment: current,
    group_pools: Object.keys(payload.pool_role_map ?? {}),
    candidates: summarizeSwapScore(feasibility, input.staffId),
    feasibility,
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;
const dayKey = (date: Date) => date.toISOString().slice(0, 10);

/**
 * First and last day of the unbroken run of rostered days (any staff member) that contains `date`,
 * starting no earlier than today. Null when `date` itself has no planned roster.
 */
export async function plannedWindow(organizationId: number, date: string): Promise<{ start: Date; end: Date } | null> {
  const today = appToday();
  const target = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(target.getTime()) || target < today) return null;
  const months: Array<{ year: number; month: number }> = [];
  for (let cursor = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1)); cursor <= new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 2, 1)); cursor = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1))) {
    months.push({ year: cursor.getUTCFullYear(), month: cursor.getUTCMonth() + 1 });
  }
  const rows = await prisma.rostering.findMany({ where: { organization_id: organizationId, OR: months }, select: { employee_centric: true } });
  const planned = new Set<string>();
  for (const row of rows) {
    for (const days of Object.values((row.employee_centric ?? {}) as Record<string, Record<string, unknown>>)) {
      for (const day of Object.keys(days ?? {})) planned.add(day);
    }
  }
  if (!planned.has(date)) return null;
  let start = target;
  while (start > today && planned.has(dayKey(new Date(start.getTime() - DAY_MS)))) start = new Date(start.getTime() - DAY_MS);
  let end = target;
  while (planned.has(dayKey(new Date(end.getTime() + DAY_MS)))) end = new Date(end.getTime() + DAY_MS);
  return { start, end };
}

export function isFutureOrToday(date: string) {
  return date >= appToday().toISOString().slice(0, 10);
}
