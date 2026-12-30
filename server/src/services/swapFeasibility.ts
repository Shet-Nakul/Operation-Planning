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
    ws.on('error', err => finish(() => reject(new SwapFeasibilityError(502, `Cannot reach the solver: ${err.message}`))));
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

  // Same window as a run triggered by a data change: today through the end of next month,
  // extended to the end of the swap date's month when that is later.
  const swapDay = new Date(`${input.date}T00:00:00Z`);
  const endDate = new Date(Date.UTC(swapDay.getUTCFullYear(), swapDay.getUTCMonth() + 1, 0));
  const payloads = await prepareSchedulePayload(organizationId, { triggerDate: new Date(), endDate, poolIds, keepSmallGroups: true });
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

export function isFutureOrToday(date: string) {
  return date >= appToday().toISOString().slice(0, 10);
}
