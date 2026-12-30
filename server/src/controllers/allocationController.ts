import { Response } from 'express';
import { z } from 'zod';
import { AuthRequest } from '../middlewares/auth';
import { getResolvedOrgId } from '../utils/getOrgFilter';
import { appDateString, parseAppDateTime } from '../config/appTime';
import { AllocationError, AllocationInput, buildAllocationGroups, prepareAllocationPayloads } from '../services/allocationPayloadPreparer';
import { listAllocations, runAllocation } from '../services/patientAllocation';

const fieldKey = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/, 'must be a unit field key such as bed_id');

const allocationSchema = z.object({
  organization_id: z.number().int().optional(),
  /** Optional filters: only the groups of this department / ward. Default: every group. */
  ward_id: z.number().int().optional(),
  department_id: z.number().int().optional(),
  /** Start day and time in APP_TIMEZONE; default now. */
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'date must be YYYY-MM-DD').optional(),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'time must be HH:MM').optional(),
  bed_field: fieldKey.optional(),
  acuity_field: fieldKey.optional(),
  defaults: z.object({
    competency_score: z.number().int().min(0).max(10).optional(),
    min_assignment: z.number().int().min(0).optional(),
    max_assignment: z.number().int().min(0).optional(),
  }).strict().optional(),
}).strict().refine(d => d.time == null || d.date != null, { message: 'time needs a date', path: ['time'] });

function toInput(body: z.infer<typeof allocationSchema>): AllocationInput {
  const at = body.date ? parseAppDateTime(`${body.date}T${body.time ?? '00:00'}`) : new Date();
  return {
    wardId: body.ward_id,
    departmentId: body.department_id,
    at,
    bedField: body.bed_field,
    acuityField: body.acuity_field,
    defaults: body.defaults,
  };
}

function fail(res: Response, err: any) {
  if (err instanceof z.ZodError) return res.status(400).json({ success: false, error: 'Validation error', details: err.errors });
  if (err instanceof AllocationError) {
    return res.status(err.status).json({ success: false, error: err.message, ...(err.details ? { details: err.details } : {}) });
  }
  console.error('Bed allocation failed:', err);
  return res.status(500).json({ success: false, error: 'Bed allocation failed' });
}

/** POST /api/allocation/payload: build every group's solver request and report problems; nothing is sent or saved. */
export async function previewAllocationPayload(req: AuthRequest, res: Response) {
  try {
    const orgId = getResolvedOrgId(req);
    if (!orgId) return res.status(400).json({ success: false, error: 'Organization ID is required' });
    const { prepared, skipped, unmatched } = await prepareAllocationPayloads(orgId, toInput(allocationSchema.parse(req.body)));
    res.json({
      success: true,
      groups: prepared.map(({ payload, summary }) => ({ group: summary.group.key, name: summary.group.name, ready: summary.problems.length === 0, summary, payload })),
      skipped,
      unmatched_bed_pools: unmatched,
    });
  } catch (err) {
    fail(res, err);
  }
}

/** POST /api/allocation: every group's payload to the solver, one at a time; saves and returns each answer. */
export async function createAllocation(req: AuthRequest, res: Response) {
  try {
    const orgId = getResolvedOrgId(req);
    if (!orgId) return res.status(400).json({ success: false, error: 'Organization ID is required' });
    const result = await runAllocation(orgId, toInput(allocationSchema.parse(req.body)));
    const { unmatched, ...data } = result;
    const body = { ...data, unmatched_bed_pools: unmatched };
    if (!result.results.length) return res.status(409).json({ success: false, error: 'No group could be allocated', ...body });
    res.status(201).json({ success: true, data: body });
  } catch (err) {
    fail(res, err);
  }
}

/** GET /api/allocation/groups: how pools are grouped (department + ward); nothing is built. */
export async function getAllocationGroups(req: AuthRequest, res: Response) {
  try {
    const orgId = getResolvedOrgId(req);
    if (!orgId) return res.status(400).json({ success: false, error: 'Organization ID is required' });
    const { groups, unmatched } = await buildAllocationGroups(orgId);
    res.json({
      success: true,
      data: groups.map(g => ({ group: g.key, name: g.name, department_id: g.department_id, department: g.department, ward_id: g.ward_id, ward: g.ward, staff_pools: g.staffPools, bed_pools: g.resourcePools.map(p => p.pool_id) })),
      unmatched_bed_pools: unmatched,
    });
  } catch (err) {
    fail(res, err);
  }
}

const listSchema = z.object({
  group: z.string().optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'from must be YYYY-MM-DD').optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'to must be YYYY-MM-DD').optional(),
  orgId: z.string().optional(),
});

/** GET /api/allocation?group=&from=&to= : saved blocks (all groups unless `group`, comma list), days in APP_TIMEZONE, `to` inclusive. */
export async function getAllocations(req: AuthRequest, res: Response) {
  try {
    const orgId = getResolvedOrgId(req);
    if (!orgId) return res.status(400).json({ success: false, error: 'Organization ID is required' });
    const q = listSchema.parse(req.query);
    const fromDay = q.from ?? appDateString();
    const toDay = q.to ?? fromDay;
    if (toDay < fromDay) return res.status(400).json({ success: false, error: 'from must be on or before to' });
    const next = new Date(`${toDay}T00:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    const groups = q.group ? q.group.split(',').map(g => g.trim()).filter(Boolean) : null;
    const data = await listAllocations(orgId, groups, parseAppDateTime(fromDay), parseAppDateTime(next.toISOString().slice(0, 10)));
    res.json({ success: true, range: { from: fromDay, to: toDay }, data });
  } catch (err) {
    fail(res, err);
  }
}
