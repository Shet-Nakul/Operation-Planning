/**
 * Writes the bed allocation onto the beds themselves: for the block running now, each bed's
 * `assigned_to` / `assigned_at` / `estimated_release` show the staff member allocated to it, but only
 * once that staff member is marked PRESENT (Attendance) for a shift covering the block. When the
 * block ends, or the staff member is no longer PRESENT, the bed is cleared (`last_released_at` set).
 *
 * Runs after attendance is saved, after an allocation run is saved, and on a 60 s timer so beds move
 * to the next block's staff when it starts. Every bed change is a UNIT_UPDATED resource event; those
 * events do not re-run the allocation (no loop).
 */
import logger from '../config/logger';
import prisma from '../models/prisma';
import { appDateString, parseAppDateTime } from '../config/appTime';
import { diffValues, recordResourceEvents, ResourceEventInput } from './resourceEvents';

const TICK_MS = 60_000;

export type AllocationBlock = { staff_id: string; start_at: Date; end_at: Date; bed_ids: unknown };
export type PresentShift = { staff_id: string; date: string; start_time: string; end_time: string };
export type BedUnit = {
  id: number; unit_id: string; pool_code: string; status: string; fields: unknown;
  assigned_to: string | null; assigned_at: Date | null; estimated_release: Date | null; last_released_at: Date | null;
};
export type BedUpdate = {
  unit: BedUnit;
  data: { assigned_to: string | null; assigned_at: Date | null; estimated_release: Date | null; last_released_at?: Date };
  reason: string;
};

const hhmm = (value: string) => {
  const [h = '0', m = '0'] = String(value).split(':');
  return `${h.padStart(2, '0')}:${m.padStart(2, '0')}`;
};

/** The instants a shift covers on a day (overnight shifts end the next day), in APP_TIMEZONE. */
export function shiftWindow(date: string, startTime: string, endTime: string): { start: Date; end: Date } {
  const start = parseAppDateTime(`${date}T${hhmm(startTime)}`);
  let end = parseAppDateTime(`${date}T${hhmm(endTime)}`);
  if (end.getTime() <= start.getTime()) end = new Date(end.getTime() + 24 * 3600_000);
  return { start, end };
}

const bedKeys = (unit: BedUnit) => {
  const keys = [unit.unit_id];
  const bedId = (unit.fields as Record<string, unknown> | null)?.bed_id;
  if (typeof bedId === 'string' && bedId) keys.push(bedId);
  return keys;
};

/**
 * Pure: which beds should change now. A bed is assigned to the staff member of the block running at
 * `now` if they are PRESENT for a shift overlapping that block; any other bed that still shows
 * someone is cleared. Beds in MAINTENANCE are left alone.
 */
export function planBedAssignments(blocks: AllocationBlock[], present: PresentShift[], units: BedUnit[], now: Date): BedUpdate[] {
  const t = now.getTime();
  const windows = present.map(p => ({ staff: p.staff_id, ...shiftWindow(p.date, p.start_time, p.end_time) }));
  const wanted = new Map<string, { staff: string; start: Date; end: Date }>(); // bed key -> assignment
  for (const block of blocks) {
    if (!(block.start_at.getTime() <= t && t < block.end_at.getTime())) continue;
    const onDuty = windows.some(w => w.staff === block.staff_id && w.start < block.end_at && w.end > block.start_at);
    if (!onDuty) continue;
    for (const bed of Array.isArray(block.bed_ids) ? block.bed_ids : []) {
      if (typeof bed === 'string') wanted.set(bed, { staff: block.staff_id, start: block.start_at, end: block.end_at });
    }
  }
  const updates: BedUpdate[] = [];
  for (const unit of units) {
    if (unit.status === 'MAINTENANCE') continue;
    const want = bedKeys(unit).map(key => wanted.get(key)).find(Boolean);
    if (want) {
      const same = unit.assigned_to === want.staff && unit.assigned_at?.getTime() === want.start.getTime()
        && unit.estimated_release?.getTime() === want.end.getTime();
      if (!same) {
        updates.push({
          unit,
          data: { assigned_to: want.staff, assigned_at: want.start, estimated_release: want.end },
          reason: `Bed allocation: ${want.staff} is PRESENT and allocated to this bed`,
        });
      }
    } else if (unit.assigned_to) {
      updates.push({
        unit,
        data: { assigned_to: null, assigned_at: null, estimated_release: null, last_released_at: now },
        reason: 'Bed allocation: no PRESENT staff allocated to this bed now',
      });
    }
  }
  return updates;
}

/** Load blocks, attendance and beds for one organization and apply the changes. */
export async function syncBedAssignments(organizationId: number, now: Date = new Date()): Promise<{ assigned: number; cleared: number }> {
  const blocks = await prisma.patientAllocation.findMany({
    where: { organization_id: organizationId, start_at: { lte: now }, end_at: { gt: now } },
    select: { staff_id: true, start_at: true, end_at: true, bed_ids: true },
  });
  const staffCodes = [...new Set(blocks.map(b => b.staff_id))];
  // Shifts that can cover now started today or yesterday (overnight).
  const day = (offset: number) => appDateString(new Date(now.getTime() + offset * 24 * 3600_000)); // calendar days in APP_TIMEZONE
  const attendance = staffCodes.length ? await prisma.attendance.findMany({
    where: { organization_id: organizationId, status: 'PRESENT', staff: { staff_id: { in: staffCodes } }, date: { in: [day(-1), day(0), day(1)] } },
    select: { date: true, staff: { select: { staff_id: true } }, shift: { select: { start_time: true, end_time: true } } },
  }) : [];
  const present: PresentShift[] = attendance.map(a => ({ staff_id: a.staff.staff_id, date: a.date, start_time: a.shift.start_time, end_time: a.shift.end_time }));
  const unitRows = await prisma.resourceUnit.findMany({
    where: { pool: { organization_id: organizationId } },
    select: { id: true, unit_id: true, status: true, fields: true, assigned_to: true, assigned_at: true, estimated_release: true, last_released_at: true, pool: { select: { pool_id: true } } },
  });
  const units: BedUnit[] = unitRows.map(u => ({ ...u, pool_code: u.pool.pool_id }));
  const updates = planBedAssignments(blocks, present, units, now);
  if (!updates.length) return { assigned: 0, cleared: 0 };

  await prisma.$transaction(async tx => {
    const events: ResourceEventInput[] = [];
    for (const update of updates) {
      const after = await tx.resourceUnit.update({ where: { id: update.unit.id }, data: update.data });
      events.push({
        organization_id: organizationId,
        pool_id: update.unit.pool_code,
        unit_id: update.unit.unit_id,
        event_type: 'UNIT_UPDATED',
        changes: diffValues(update.unit as any, after as any, ['assigned_to', 'assigned_at', 'estimated_release', 'last_released_at']),
        details: { source: 'bed_allocation' },
        reason: update.reason,
      });
    }
    // These writes come from the allocation itself, so they must not re-run it.
    await recordResourceEvents(tx, {} as any, events, { markAllocation: false });
  });
  const assigned = updates.filter(u => u.data.assigned_to).length;
  logger.info(`Bed assignments updated for organization ${organizationId}: ${assigned} assigned, ${updates.length - assigned} cleared`);
  return { assigned, cleared: updates.length - assigned };
}

/** Fire-and-forget sync (after attendance or an allocation run); errors are only logged. */
export function queueBedAssignmentSync(organizationId: number): void {
  void syncBedAssignments(organizationId).catch(err => logger.error(`Bed assignment sync failed for organization ${organizationId}`, err));
}

/** Every 60 s: move beds to the staff of the block that is running now. */
export function startBedAssignmentSync(intervalMs = TICK_MS): void {
  setInterval(async () => {
    try {
      const now = new Date();
      const orgs = await prisma.patientAllocation.findMany({
        where: { OR: [{ start_at: { lte: now }, end_at: { gt: now } }, { end_at: { lte: now, gt: new Date(now.getTime() - 2 * intervalMs) } }] },
        select: { organization_id: true }, distinct: ['organization_id'],
      });
      const withAssigned = await prisma.resourceUnit.findMany({ where: { assigned_to: { not: null } }, select: { pool: { select: { organization_id: true } } } });
      const ids = new Set([...orgs.map(o => o.organization_id), ...withAssigned.map(u => u.pool.organization_id)]);
      for (const id of ids) await syncBedAssignments(id, now);
    } catch (err) {
      logger.error('Bed assignment sync tick failed', err);
    }
  }, intervalMs);
  logger.info(`Bed assignment sync started (every ${intervalMs / 1000}s)`);
}
