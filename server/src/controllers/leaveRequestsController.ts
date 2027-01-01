import { Request, Response } from 'express';
import prisma from '../models/prisma';
import logger from '../config/logger';
import { z } from 'zod';
import { leaveEntitlementKeySchema } from '../utils/annualEntitlements';
import { entitlementsForContract, planEntitlementDeduction, planPreferredShiftCharge, isPreferredShiftKey } from '../services/staffEntitlements';
import { pruneDepletedKeys } from '../services/entitlementPeriods';
import { getOrgFilter, getResolvedOrgId } from '../utils/getOrgFilter';
import { getRequestIdentity, resolveRequestSupervisors, resolveStaffRequestReviewers, requestReviewerIds, isValidRequestDate, resolveStaffUserIds, isSwapRequest, resolveSwapReviewers, swapVisibilityUserIds } from '../services/staffRequestWorkflow';
import { markPlanningDirty } from '../services/planningAutoTrigger';
import { markSchedulingDirty, staffPoolIds } from '../services/schedulingAutoTrigger';
import { getProcessState } from '../services/schedulingProcessManager';
import { swapInRosterViews, datesBetween, datesByMonth } from '../services/rosterSwap';
import { appTimeZone, appToday } from '../config/appTime';
import { checkSwapFeasibility, SwapFeasibilityError, isFutureOrToday } from '../services/swapFeasibility';

const staffRequestSchema = z.object({
  staff_id: z.string(),
  request_category: z.enum(['LEAVE', 'SHIFT']),
  // LeaveType.entitlement_key (e.g. yearlyEntitledAnnualLeaves). Stable across leave type renames.
  leave_type_key: leaveEntitlementKeySchema.optional(),
  shift: z.string().optional(),
  // Preferred-shift (SHIFT, non-swap) only: which <yearly|monthly>Entitled[Name]PreferredShifts key to use. Auto-picked when omitted.
  entitlement_key: z.string().refine(isPreferredShiftKey, {
    message: 'entitlement_key must match <yearly|monthly>Entitled[Name]PreferredShifts (e.g. yearlyEntitledPreferredShifts)',
  }).optional(),
  pool_id: z.string().nullable().optional(),
  start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'start_date must be in YYYY-MM-DD format'),
  end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'end_date must be in YYYY-MM-DD format'),
  status: z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional(),
  reason: z.string().optional(),
  metadata: z.any().optional(),
  swap: z.object({
    target_staff_id: z.string(),
    preferred_shift: z.string(),
  }).optional(),
});

/**
 * Earliest start_date for a preferred shift: the day after tomorrow, so no one asks to change today's or
 * tomorrow's roster. "Today" is the calendar date in APP_TIMEZONE (config/appTime.ts).
 */
export function earliestPreferredShiftDate(now: Date = new Date(), timeZone: string = appTimeZone()): string {
  const d = appToday(now, timeZone);
  d.setUTCDate(d.getUTCDate() + 2);
  return d.toISOString().slice(0, 10);
}

async function validateRequestPayload(data: z.infer<typeof staffRequestSchema>, organization_id: number) {
  if (data.request_category === 'LEAVE') {
    if (!data.leave_type_key) {
      throw new Error('leave_type_key is required for LEAVE requests');
    }
    if (data.shift && data.shift !== 'V') {
      throw new Error('shift must be "V" for LEAVE requests');
    }
    if (data.pool_id !== undefined && data.pool_id !== null) {
      throw new Error('pool_id must be null for LEAVE requests');
    }
    if (data.entitlement_key) throw new Error('entitlement_key is only valid for preferred-shift (SHIFT) requests; LEAVE uses leave_type_key');
  }
  if (data.request_category === 'SHIFT') {
    if (data.leave_type_key) throw new Error('leave_type_key is only valid for LEAVE requests');
    if (data.entitlement_key && data.swap) throw new Error('entitlement_key is not used for shift swaps (swaps use no entitlement)');
    if (!data.shift) throw new Error('shift is required for SHIFT requests');
    // shift must be an ACTIVE Shift catalog alias of this organization (no built-in values; leave uses "V")
    const shifts = await prisma.shift.findMany({ where: { organization_id, status: 'ACTIVE' } });
    const aliases = new Set(shifts.map(s => s.alias));
    if (!aliases.has(data.shift)) {
      throw new Error('shift must be one of the organization\'s shift aliases');
    }
  }
  if (data.request_category === 'SHIFT' && !data.swap) {
    const earliest = earliestPreferredShiftDate();
    if (data.start_date < earliest) {
      throw new Error(`Preferred shifts cannot be requested for past days, today or tomorrow: start_date must be ${earliest} or later`);
    }
  }
  if (data.start_date > data.end_date) {
    throw new Error('start_date must be on or before end_date');
  }
  if (!isValidRequestDate(data.start_date) || !isValidRequestDate(data.end_date)) throw new Error('Valid calendar dates are required');
  if ((Date.parse(data.end_date) - Date.parse(data.start_date)) / 86400000 > 365) throw new Error('Request date range cannot exceed one year');
}

function formatStaffRequest(request: any) {
  return {
    id: request.id,
    staff_name: request.staff?.name,
    staff_department: request.staff?.department,
    staff_designation: request.staff?.designation,
    can_review: request.can_review ?? false,
    organization_id: request.organization_id,
    staff_id: request.staff?.staff_id ?? request.staff_id,
    request_category: request.request_type,
    leave_type_key: request.leave_type?.entitlement_key ?? null,
    // Display label only: follows the leave type's current name. The request itself is linked by id/key.
    leave_type_name: request.leave_type?.name ?? null,
    shift: request.shift_preference,
    start_date: request.start_date,
    end_date: request.end_date,
    status: request.status,
    reason: request.reason,
    requested_by: (request.metadata && (request.metadata.requested_by ?? null)) || null,
    updated_by: (request.metadata && (request.metadata.updated_by ?? null)) || null,
    pool_id: (() => {
      const m = request.metadata as any;
      if (!m) return null;
      if (typeof m.pool_id === 'string') return m.pool_id;
      if (typeof m.pool_id === 'number') return null; // unknown numeric id stored previously
      return null;
    })(),
    metadata: request.metadata,
    created_at: request.created_at,
    updated_at: request.updated_at,
  };
}

export async function createStaffRequest(req: Request, res: Response) {
  try {
    const validatedData = staffRequestSchema.parse(req.body);
    const organization_id = getResolvedOrgId(req);
    if (!organization_id) {
      return res.status(400).json({ error: 'Organization context is required' });
    }
    await validateRequestPayload(validatedData, organization_id);

    let leaveType: any = null;
    if (validatedData.leave_type_key) {
      leaveType = await prisma.leaveType.findFirst({
        where: { organization_id, entitlement_key: validatedData.leave_type_key, status: 'ACTIVE' },
      });
      if (!leaveType) {
        return res.status(400).json({ error: 'leave_type_key must match the entitlement_key of an active leave type in this organization' });
      }
    }

    let pool: any = null;
    if (validatedData.pool_id !== undefined && validatedData.pool_id !== null) {
      pool = await prisma.resourcePool.findUnique({ where: { pool_id: validatedData.pool_id } });
      if (!pool || pool.organization_id !== organization_id) {
        return res.status(400).json({ error: 'pool_id must reference a resource pool in this organization' });
      }
    }

    const staff = await prisma.staff.findUnique({ where: { staff_id: validatedData.staff_id } });
    if (!staff || staff.organization_id !== organization_id) {
      return res.status(400).json({ error: 'staff_id must reference a staff member in this organization' });
    }

    const actor = (req as any).user;
    const identity = await getRequestIdentity(actor.id, organization_id);
    if (actor.role !== 'ADMIN' && !identity.ownStaff.some(member => member.id === staff.id)) {
      return res.status(403).json({ error: 'You may only submit requests for your own staff profile' });
    }
    if (validatedData.status && validatedData.status !== 'PENDING') return res.status(400).json({ error: 'New requests must be pending' });

    if (validatedData.swap) {
      if (validatedData.request_category !== 'SHIFT') return res.status(400).json({ error: 'Shift swap requests must use the SHIFT category' });
      const colleague = await prisma.staff.findUnique({ where: { staff_id: validatedData.swap.target_staff_id } });
      if (!colleague || colleague.organization_id !== organization_id) return res.status(400).json({ error: 'swap.target_staff_id must reference a staff member in this organization' });
      if (colleague.id === staff.id) return res.status(400).json({ error: 'Cannot request a shift swap with yourself' });
      const shifts = await prisma.shift.findMany({ where: { organization_id, status: 'ACTIVE' } });
      const aliases = new Set(shifts.map(s => s.alias));
      if (!aliases.has(validatedData.swap.preferred_shift)) {
        return res.status(400).json({ error: "swap.preferred_shift must be one of the organization's shift aliases" });
      }
      // The colleague has to accept before the swap date, so the first swap day must be after today.
      const today = appToday(new Date(), appTimeZone()).toISOString().slice(0, 10);
      if (validatedData.start_date <= today) return res.status(400).json({ error: `A swap must start after today (${today} in ${appTimeZone()}) so the colleague can accept it first` });
      const targetUserIds = await resolveStaffUserIds(colleague);
      if (!targetUserIds.length) return res.status(400).json({ error: 'The selected colleague has no active login account to receive the swap request' });
      // Where the roster is already planned, it must show the requester on `shift` and the colleague on `preferred_shift`.
      for (const { year, month, dates } of datesByMonth(datesBetween(validatedData.start_date, validatedData.end_date))) {
        const roster = await prisma.rostering.findUnique({ where: { organization_id_year_month: { organization_id, year, month } } });
        if (!roster) continue;
        const check = swapInRosterViews(roster, { requester: staff.staff_id, colleague: colleague.staff_id, requesterShift: validatedData.shift!, colleagueShift: validatedData.swap.preferred_shift, dates });
        if (!check.ok) {
          const describe = (entry: { pool: string | null; shift: string } | null) => entry ? `${entry.shift}${entry.pool ? ` (${entry.pool})` : ''}` : 'not rostered';
          return res.status(409).json({
            error: `The roster does not match this swap (${staff.staff_id} on ${validatedData.shift}, ${colleague.staff_id} on ${validatedData.swap.preferred_shift}): ` +
              check.mismatches.map(m => `${m.date}: ${staff.staff_id} ${describe(m.requester)}, ${colleague.staff_id} ${describe(m.colleague)}`).join('; '),
            mismatches: check.mismatches,
          });
        }
      }

      const swapRequest = await prisma.leaveShiftRequest.create({
        data: {
          organization_id,
          staff_id: staff.id,
          request_type: 'SHIFT',
          shift_preference: validatedData.shift,
          start_date: validatedData.start_date,
          end_date: validatedData.end_date,
          status: 'PENDING',
          reason: validatedData.reason,
          metadata: {
            pool_id: validatedData.pool_id ?? null,
            requested_by: actor.id,
            swap: true,
            stage: 'COLLEAGUE',
            target_staff_id: colleague.id,
            target_staff_code: colleague.staff_id,
            target_colleague_name: colleague.name,
            target_user_ids: targetUserIds,
            own_shift: validatedData.shift,
            preferred_shift: validatedData.swap.preferred_shift,
          },
        },
        include: { leave_type: true, staff: true },
      });
      return res.status(201).json({ success: true, data: formatStaffRequest({ ...swapRequest, can_review: false }), message: `Shift swap request sent to ${colleague.staff_id} (${colleague.name}) to accept` });
    }

    const isPreferredShift = validatedData.request_category === 'SHIFT';
    const reviewerIds = await resolveStaffRequestReviewers(staff);
    // Preferred shifts are approved automatically, so they don't need a supervisor; leave does.
    if (!isPreferredShift && !reviewerIds.length) return res.status(400).json({ error: 'No active supervisor account is linked, or the staff member is their own supervisor. Assign another active supervisor account.' });

    const requestData = {
      organization_id,
      staff_id: staff.id,
      request_type: validatedData.request_category,
      leave_type_id: leaveType?.id || undefined,
      shift_preference: validatedData.request_category === 'LEAVE' ? 'V' : validatedData.shift,
      start_date: validatedData.start_date,
      end_date: validatedData.end_date,
      status: 'PENDING',
      reason: validatedData.reason,
    };
    const baseMetadata = { pool_id: validatedData.pool_id ?? null, requested_by: actor.id, supervisor_user_ids: reviewerIds };

    if (isPreferredShift) {
      // Preferred shift: once every check passes it is APPROVED straight away and its days come off
      // availableEntitlements. The staff row is locked so two requests can't both spend the same balance.
      const outcome = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "staff" WHERE id = ${staff.id} FOR UPDATE`;
        const staffRow = await tx.staff.findUniqueOrThrow({
          where: { id: staff.id },
          select: { availableEntitlements: true, organization_id: true, contract_id: true },
        });
        const charge = planPreferredShiftCharge(staffRow.availableEntitlements, validatedData.start_date, validatedData.end_date, validatedData.entitlement_key);
        if (!charge.ok) return charge;
        const approvedAt = new Date();
        const created = await tx.leaveShiftRequest.create({
          data: {
            ...requestData,
            status: 'APPROVED',
            updated_by_at: approvedAt,
            metadata: {
              ...baseMetadata,
              auto_approved: true,
              reviewed_at: approvedAt.toISOString(),
              entitlement_deduction: { applied: true, charged_on: 'APPLY', key: charge.key, days: charge.days, before: charge.before, after: charge.after },
            },
          },
          include: { leave_type: true, staff: true },
        });
        const contractKeys = Object.keys(await entitlementsForContract(staffRow.organization_id, staffRow.contract_id));
        await tx.staff.update({ where: { id: staff.id }, data: { availableEntitlements: pruneDepletedKeys(charge.entitlements, contractKeys) } });
        return { ok: true as const, created, key: charge.key, days: charge.days };
      });
      if (!outcome.ok) return res.status(outcome.status).json({ error: outcome.error });
      // Approved now, so the next roster / plan run should pick it up.
      markPlanningDirty(organization_id);
      markSchedulingDirty(organization_id, staffPoolIds(staff));
      return res.status(201).json({
        success: true,
        data: formatStaffRequest(outcome.created),
        message: `Preferred shift approved automatically; ${outcome.days} day(s) taken from ${outcome.key}`,
      });
    }

    const leaveShiftRequest = await prisma.leaveShiftRequest.create({
      data: { ...requestData, metadata: baseMetadata },
      include: { leave_type: true, staff: true },
    });

    res.status(201).json({ success: true, data: formatStaffRequest(leaveShiftRequest), message: 'Staff request created successfully' });
  } catch (err: any) {
    if (err.name === 'ZodError') {
      return res.status(400).json({ error: err.issues.map((issue: any) => issue.message).join(', ') });
    }
    return res.status(400).json({ error: err.message || 'Invalid request payload' });
  }
}

export async function getStaffRequests(req: Request, res: Response) {
  try {
    const filter: any = getOrgFilter(req);
    if (req.query.staffId) {
      const s = await prisma.staff.findUnique({ where: { staff_id: String(req.query.staffId) } });
      if (!s) return res.status(400).json({ error: 'staffId query must reference a valid staff_id' });
      filter.staff_id = s.id;
    }
    if (req.query.status) filter.status = String(req.query.status);
    const actor = (req as any).user;
    const identity = await getRequestIdentity(actor.id, getResolvedOrgId(req)!);
    const requests = await prisma.leaveShiftRequest.findMany({
      where: filter,
      include: { leave_type: true, staff: true },
      orderBy: { created_at: 'desc' },
    });
    const routed = await Promise.all(requests.map(async request => {
      const swap = isSwapRequest(request.metadata);
      const actionReviewers = swap
        ? (request.status === 'PENDING' ? await resolveSwapReviewers(request.staff, request.metadata) : [])
        : (request.status === 'PENDING' ? await resolveStaffRequestReviewers(request.staff) : requestReviewerIds(request.metadata));
      const visibilityIds = swap ? [...swapVisibilityUserIds(request.metadata), ...actionReviewers] : actionReviewers;
      const isOwn = identity.ownStaff.some(member => member.id === request.staff_id);
      return { ...request, visibilityIds, can_review: request.status === 'PENDING' && actionReviewers.includes(actor.id) && !isOwn };
    }));
    const visible = routed.filter(request => actor.role === 'ADMIN' || identity.ownStaff.some(member => member.id === request.staff_id) || request.visibilityIds.includes(actor.id));
    res.json({ success: true, data: visible.map(formatStaffRequest) });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to retrieve leave/shift requests' });
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Staff request ids are UUIDs; anything else is a 400 before touching the database. */
function requestIdFrom(req: Request, res: Response): string | null {
  const id = String(req.params.id);
  if (UUID_RE.test(id)) return id;
  res.status(400).json({ error: 'Invalid request id: must be a UUID' });
  return null;
}

export async function getStaffRequestById(req: Request, res: Response) {
  try {
    const id = requestIdFrom(req, res);
    if (!id) return;
    const request = await prisma.leaveShiftRequest.findUnique({ where: { id }, include: { leave_type: true, staff: true } });
    if (!request) return res.status(404).json({ error: 'Leave/shift request not found' });
    if (request.organization_id !== getResolvedOrgId(req)) {
      return res.status(403).json({ error: 'Insufficient permissions' });
    }
    const actor = (req as any).user;
    const identity = await getRequestIdentity(actor.id, request.organization_id);
    const swap = isSwapRequest(request.metadata);
    const actionReviewers = swap
      ? (request.status === 'PENDING' ? await resolveSwapReviewers(request.staff, request.metadata) : [])
      : (request.status === 'PENDING' ? await resolveStaffRequestReviewers(request.staff) : requestReviewerIds(request.metadata));
    const visibilityIds = swap ? [...swapVisibilityUserIds(request.metadata), ...actionReviewers] : actionReviewers;
    const isOwnRequest = identity.ownStaff.some(member => member.id === request.staff_id);
    if (actor.role !== 'ADMIN' && !isOwnRequest && !visibilityIds.includes(actor.id)) return res.status(403).json({ error: 'Insufficient permissions' });
    res.json({ success: true, data: formatStaffRequest({ ...request, can_review: request.status === 'PENDING' && !isOwnRequest && actionReviewers.includes(actor.id) }) });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to retrieve leave/shift request' });
  }
}

export async function updateStaffRequest(req: Request, res: Response) {
  try {
    const id = requestIdFrom(req, res);
    if (!id) return;
    const existingRequest = await prisma.leaveShiftRequest.findUnique({ where: { id }, include: { leave_type: true, staff: true } });
    if (!existingRequest) return res.status(404).json({ error: 'Leave/shift request not found' });
    if (existingRequest.organization_id !== getResolvedOrgId(req)) {
      return res.status(403).json({ error: 'Insufficient permissions' });
    }

    const actor = (req as any).user;
    if (isSwapRequest(existingRequest.metadata)) {
      const meta = (existingRequest.metadata as any) ?? {};
      if (existingRequest.status !== 'PENDING') return res.status(409).json({ error: 'This request has already been reviewed' });
      // The colleague chosen for the swap is the only one who decides it.
      const actionReviewers = await resolveSwapReviewers(existingRequest.staff, existingRequest.metadata);
      if (!actionReviewers.includes(actor.id)) {
        return res.status(403).json({ error: 'Only the colleague asked to swap may accept or decline this swap' });
      }
      const decision = z.object({ status: z.enum(['APPROVED', 'REJECTED']) }).strict().parse(req.body);
      const now = new Date();
      const nowIso = now.toISOString();
      let data: any;
      let finalize = false;
      const colleagueDecision = { by: actor.id, status: decision.status, at: nowIso };
      if (decision.status === 'REJECTED') {
        data = { status: 'REJECTED', updated_by_at: now, metadata: { ...meta, updated_by: actor.id, reviewed_at: nowIso, colleague_decision: colleagueDecision } };
      } else {
        const today = appToday(now, appTimeZone()).toISOString().slice(0, 10);
        if (existingRequest.start_date <= today) {
          return res.status(409).json({ error: `The swap starts on ${existingRequest.start_date}; it had to be accepted before that date (today is ${today})` });
        }
        data = { status: 'APPROVED', updated_by_at: now, metadata: { ...meta, updated_by: actor.id, reviewed_at: nowIso, colleague_decision: colleagueDecision } };
        finalize = true;
      }
      if (finalize) {
        // A rostering run that started before this approval would write its result over the swapped roster.
        if (getProcessState().running) {
          return res.status(409).json({ error: 'A rostering run is in progress; approve the swap again once it has finished.' });
        }
        const target = typeof meta.target_staff_code === 'string' ? { staff_id: meta.target_staff_code }
          : typeof meta.target_staff_id === 'number' ? { id: meta.target_staff_id }
          : typeof meta.target_staff_id === 'string' ? { staff_id: meta.target_staff_id } : null;
        if (!target) return res.status(400).json({ error: 'The swap colleague is missing; resubmit this swap before approval.' });
        const participants = await prisma.staff.findMany({
          where: { organization_id: existingRequest.organization_id, OR: [{ id: existingRequest.staff_id }, target] },
        });
        if (participants.length !== 2) return res.status(400).json({ error: 'Both swap participants must still belong to this organization.' });
        const requester = participants.find(member => member.id === existingRequest.staff_id)!;
        const colleague = participants.find(member => member.id !== existingRequest.staff_id)!;
        const requesterShift = typeof meta.own_shift === 'string' ? meta.own_shift : existingRequest.shift_preference;
        const colleagueShift = meta.preferred_shift;
        if (typeof requesterShift !== 'string' || typeof colleagueShift !== 'string') {
          return res.status(400).json({ error: 'The swap is missing its shifts; resubmit this swap before approval.' });
        }

        // Swap the two staff members directly in the stored roster (no solver run), in the same
        // transaction as the approval. Months that have no roster yet are skipped; the approved swap is
        // still sent to the solver as a fixed request when those months are rostered.
        const outcome = await prisma.$transaction(async (tx) => {
          const applied: string[] = [];
          const notRostered: string[] = [];
          const writes: Array<{ id: number; views: object }> = [];
          for (const { year, month, dates } of datesByMonth(datesBetween(existingRequest.start_date, existingRequest.end_date))) {
            await tx.$queryRaw`SELECT id FROM "rosterings" WHERE organization_id = ${existingRequest.organization_id} AND year = ${year} AND month = ${month} FOR UPDATE`;
            const roster = await tx.rostering.findUnique({
              where: { organization_id_year_month: { organization_id: existingRequest.organization_id, year, month } },
            });
            if (!roster) { notRostered.push(...dates); continue; }
            const swapped = swapInRosterViews(roster, { requester: requester.staff_id, colleague: colleague.staff_id, requesterShift, colleagueShift, dates });
            if (!swapped.ok) return { kind: 'mismatch' as const, mismatches: swapped.mismatches };
            writes.push({ id: roster.id, views: swapped.views });
            applied.push(...dates);
          }
          const rosterSwap = { applied_dates: applied, not_rostered_dates: notRostered, at: nowIso };
          const result = await tx.leaveShiftRequest.updateMany({
            where: { id: existingRequest.id, organization_id: existingRequest.organization_id, status: 'PENDING', metadata: { equals: existingRequest.metadata! } },
            data: { ...data, metadata: { ...data.metadata, roster_swap: rosterSwap } },
          });
          if (!result.count) return { kind: 'already-reviewed' as const };
          for (const write of writes) await tx.rostering.update({ where: { id: write.id }, data: write.views });
          return { kind: 'approved' as const };
        });
        if (outcome.kind === 'already-reviewed') return res.status(409).json({ error: 'This request has already been reviewed' });
        if (outcome.kind === 'mismatch') {
          const describe = (entry: { pool: string | null; shift: string } | null) => entry ? `${entry.shift}${entry.pool ? ` (${entry.pool})` : ''}` : 'not rostered';
          return res.status(409).json({
            error: `The roster no longer matches this swap (${requester.staff_id} on ${requesterShift}, ${colleague.staff_id} on ${colleagueShift}): ` +
              outcome.mismatches.map(m => `${m.date}: ${requester.staff_id} ${describe(m.requester)}, ${colleague.staff_id} ${describe(m.colleague)}`).join('; '),
            mismatches: outcome.mismatches,
          });
        }
        markPlanningDirty(existingRequest.organization_id); // surgery planning reads the pool roster
      } else {
        const result = await prisma.leaveShiftRequest.updateMany({ where: { id: existingRequest.id, organization_id: existingRequest.organization_id, status: 'PENDING', metadata: { equals: existingRequest.metadata! } }, data });
        if (!result.count) return res.status(409).json({ error: 'This request has already been reviewed' });
      }
      const decidedSwap = await prisma.leaveShiftRequest.findUniqueOrThrow({ where: { id: existingRequest.id }, include: { staff: true, leave_type: true } });
      const message = decision.status === 'REJECTED' ? 'Swap request declined' : 'Swap accepted; shifts swapped in the roster';
      return res.json({ success: true, data: formatStaffRequest(decidedSwap), message });
    }

    const reviewers = await resolveStaffRequestReviewers(existingRequest.staff);
    if (!reviewers.includes(actor.id)) return res.status(403).json({ error: 'Only the assigned supervisor may review this request; staff cannot approve their own leave' });
    const decision = z.object({ status: z.enum(['APPROVED', 'REJECTED']) }).strict().parse(req.body);
    const decisionMetadata = { ...(existingRequest.metadata as object ?? {}), supervisor_user_ids: reviewers, updated_by: actor.id, reviewed_at: new Date().toISOString() };
    if (decision.status === 'REJECTED') {
      const result = await prisma.leaveShiftRequest.updateMany({
        where: { id: existingRequest.id, organization_id: existingRequest.organization_id, status: 'PENDING' },
        data: { status: decision.status, updated_by_at: new Date(), metadata: decisionMetadata },
      });
      if (!result.count) return res.status(409).json({ error: 'This request has already been reviewed' });
    } else {
      // APPROVED: save the decision and deduct from the staff member's availableEntitlements
      // in one transaction. The staff row is locked so concurrent approvals can't both
      // spend the same balance.
      const outcome = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "staff" WHERE id = ${existingRequest.staff_id} FOR UPDATE`;
        const staffRow = await tx.staff.findUniqueOrThrow({
          where: { id: existingRequest.staff_id },
          select: { availableEntitlements: true, organization_id: true, contract_id: true },
        });
        const plan = planEntitlementDeduction(existingRequest, staffRow.availableEntitlements);
        if (!plan.ok) return { kind: 'insufficient' as const, plan };
        const result = await tx.leaveShiftRequest.updateMany({
          where: { id: existingRequest.id, organization_id: existingRequest.organization_id, status: 'PENDING' },
          data: { status: 'APPROVED', updated_by_at: new Date(), metadata: { ...decisionMetadata, entitlement_deduction: plan.record } },
        });
        if (!result.count) return { kind: 'already-reviewed' as const };
        if (plan.entitlements) {
          // A key used up to 0 that the current contract doesn't have is removed.
          const contractKeys = Object.keys(await entitlementsForContract(staffRow.organization_id, staffRow.contract_id));
          const entitlements = pruneDepletedKeys(plan.entitlements, contractKeys);
          await tx.staff.update({ where: { id: existingRequest.staff_id }, data: { availableEntitlements: entitlements } });
        }
        return { kind: 'approved' as const };
      });
      if (outcome.kind === 'already-reviewed') return res.status(409).json({ error: 'This request has already been reviewed' });
      if (outcome.kind === 'insufficient') {
        const { key, days, available } = outcome.plan;
        return res.status(409).json({
          error: `Not enough ${key} left to approve: the request needs ${days} day(s) but only ${available} remain.`,
        });
      }
    }
    const decidedRequest = await prisma.leaveShiftRequest.findUniqueOrThrow({ where: { id: existingRequest.id }, include: { staff: true, leave_type: true } });
    if (decision.status === 'APPROVED') {
      markPlanningDirty(existingRequest.organization_id);
      markSchedulingDirty(existingRequest.organization_id, staffPoolIds(decidedRequest.staff));
    }
    return res.json({ success: true, data: formatStaffRequest(decidedRequest), message: 'Request decision saved' });

  } catch (err: any) {
    if (err.name === 'ZodError') {
      return res.status(400).json({ error: err.issues.map((issue: any) => issue.message).join(', ') });
    }
    return res.status(400).json({ error: err.message || 'Invalid request payload' });
  }
}

export async function deleteStaffRequest(req: Request, res: Response) {
  try {
    const id = requestIdFrom(req, res);
    if (!id) return;
    const existingRequest = await prisma.leaveShiftRequest.findUnique({ where: { id } });
    if (!existingRequest) return res.status(404).json({ error: 'Leave/shift request not found' });
    if (existingRequest.organization_id !== getResolvedOrgId(req)) {
      return res.status(403).json({ error: 'Insufficient permissions' });
    }

    const actor = (req as any).user;
    if ((existingRequest.metadata as any)?.requested_by !== actor.id) return res.status(403).json({ error: 'Only the requester may withdraw a pending request' });
    const removed = await prisma.leaveShiftRequest.deleteMany({ where: { id: existingRequest.id, status: 'PENDING' } });
    if (!removed.count) return res.status(409).json({ error: 'Reviewed requests cannot be withdrawn' });
    res.status(204).send();
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to delete leave/shift request' });
  }
}

export async function getSupervisorTeam(req: Request, res: Response) {
  try {
    const organizationId = getResolvedOrgId(req);
    if (!organizationId) return res.status(400).json({ error: 'Organization context is required' });
    const identity = await getRequestIdentity((req as any).user.id, organizationId);
    const accounts = await prisma.user.findMany({ where: { organization_id: organizationId, is_active: true, role: { name: { in: ['USER', 'ADMIN'] } } }, include: { role: true } });
    const team = [];
    for (const member of identity.staff) {
      if (identity.ownStaff.some(own => own.id === member.id)) continue;
      try {
        if ((await resolveRequestSupervisors(member, { accounts, profiles: identity.staff })).includes(identity.account.id)) team.push(member);
      } catch {
        continue;
      }
    }
    res.json({ success: true, data: { staff: team, own_staff: identity.ownStaff } });
  } catch {
    res.status(500).json({ error: 'Unable to load supervisor team' });
  }
}

const swapFeasibilitySchema = z.object({
  staff_id: z.string().min(1),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'date must be YYYY-MM-DD'),
  shift: z.string().min(1),
}).strict();

/**
 * POST /api/staff-requests/swap-feasibility: before a swap request is submitted, ask the
 * roster solver which colleagues could take the requester's shift on that date.
 */
export async function checkSwapFeasibilityHandler(req: Request, res: Response) {
  try {
    const input = swapFeasibilitySchema.parse(req.body);
    const organization_id = getResolvedOrgId(req);
    if (!organization_id) return res.status(400).json({ error: 'Organization context is required' });
    if (!isValidRequestDate(input.date)) return res.status(400).json({ error: 'date must be a valid calendar date' });
    if (!isFutureOrToday(input.date)) {
      return res.status(400).json({ error: `date must be today or later (${appToday().toISOString().slice(0, 10)} in ${appTimeZone()})` });
    }
    const activeShifts = await prisma.shift.findMany({ where: { organization_id, status: 'ACTIVE' } });
    if (!activeShifts.some(s => s.alias === input.shift)) {
      return res.status(400).json({ error: `shift must be one of the organization's shift aliases: ${activeShifts.map(s => s.alias).join(', ')}` });
    }

    const staff = await prisma.staff.findFirst({ where: { organization_id, staff_id: input.staff_id } });
    if (!staff) return res.status(404).json({ error: 'staff_id must reference a staff member in this organization' });
    const actor = (req as any).user;
    if (actor.role !== 'ADMIN') {
      const identity = await getRequestIdentity(actor.id, organization_id);
      if (!identity.ownStaff.some(member => member.id === staff.id)) {
        return res.status(403).json({ error: 'You may only check swaps for your own staff profile' });
      }
    }

    const result = await checkSwapFeasibility(organization_id, { staffId: input.staff_id, date: input.date, shift: input.shift });
    res.json({ success: true, data: result });
  } catch (err: any) {
    if (err.name === 'ZodError') {
      return res.status(400).json({ error: err.issues.map((issue: any) => `${issue.path.join('.') || 'body'}: ${issue.message}`).join(', ') });
    }
    if (err instanceof SwapFeasibilityError) {
      return res.status(err.status).json({ error: err.message, ...(err.details ?? {}) });
    }
    logger.error('Error checking swap feasibility:', err);
    res.status(500).json({ error: 'Failed to check swap feasibility' });
  }
}
