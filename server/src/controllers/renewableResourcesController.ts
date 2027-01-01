import type { Prisma } from '@prisma/client';
import { Request, Response } from 'express';
import prisma from '../models/prisma';
import { z } from 'zod';
import { randomUUID } from 'crypto';
import { getOrgFilter } from '../utils/getOrgFilter';
import { markPlanningDirty } from '../services/planningAutoTrigger';
import { appClockParts, appTimeString, parseAppDateTime } from '../config/appTime';
import { resolveWardName, checkWardInOrganization } from '../utils/resolveWardName';
import { recordResourceEvents, diffValues, eventRange, EventQueryError, RESOURCE_EVENT_TYPES, type ResourceEventInput } from '../services/resourceEvents';
import { unitFieldsSchema, readUnitFields, defaultUnitFieldValues, mergeUnitFieldValues, remapUnitFieldValues } from '../utils/unitFields';

const DAYS = ['monday','tuesday','wednesday','thursday','friday','saturday','sunday'] as const;
const TIME_RE = /^\d{2}:\d{2}$/;

const blockBookingSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('date_range'),
    from: z.string(),
    to: z.string(),
    reason: z.string().optional(),
  }),
  z.object({
    type: z.literal('weekly'),
    day: z.enum(DAYS),
    start: z.string().regex(TIME_RE, 'start must be HH:mm'),
    end: z.string().regex(TIME_RE, 'end must be HH:mm'),
    reason: z.string().optional(),
  }),
]);

const unitReservationSchema = z.object({
  from_datetime: z.string(),
  to_datetime: z.string(),
  reason: z.string().optional(),
  reference_id: z.string().optional(),
});

const resourceUnitSchema = z.object({
  unit_id: z.string(),
  variant: z.string().optional(),
  attributes: z.any().optional(),
  status: z.string().optional(),
  fields: z.record(z.any()).optional(), // values of the pool's unit_fields
});

function computeCurrentStatus(
  storedStatus: string,
  statusTill: Date | null,
  blockBookings: any[],
  activeReservations: Array<{ from_datetime: string; to_datetime: string }>,
): { current_status: string; status_till: string | null } {
  const now = new Date();
  const nowMs = now.getTime();

  // 1. Active reservation covering now → RESERVED
  for (const r of activeReservations) {
    const from = parseAppDateTime(r.from_datetime); // no offset = wall-clock time in APP_TIMEZONE
    const to   = parseAppDateTime(r.to_datetime);
    if (nowMs >= from.getTime() && nowMs <= to.getTime()) {
      return { current_status: 'RESERVED', status_till: r.to_datetime };
    }
  }

  // 2. Block booking covering now → BLOCKED
  const weekday = appClockParts(now).weekday; // APP_TIMEZONE
  const todayDay = DAYS[weekday === 0 ? 6 : weekday - 1];
  const nowTime = appTimeString(now);
  for (const bb of blockBookings) {
    if (bb.type === 'date_range') {
      const from = parseAppDateTime(bb.from);
      const to   = parseAppDateTime(bb.to);
      if (nowMs >= from.getTime() && nowMs <= to.getTime()) {
        return { current_status: 'BLOCKED', status_till: bb.to };
      }
    } else if (bb.type === 'weekly' && bb.day === todayDay) {
      if (nowTime >= bb.start && nowTime <= bb.end) {
        return { current_status: 'BLOCKED', status_till: null };
      }
    }
  }

  // 3. status_till expired → flip to AVAILABLE
  if (statusTill && nowMs > statusTill.getTime()) {
    return { current_status: 'AVAILABLE', status_till: null };
  }

  return { current_status: storedStatus, status_till: statusTill ? statusTill.toISOString() : null };
}

const unitSnapshot = (u: { status: string; variant?: string | null; attributes?: unknown; fields?: unknown }) => ({ status: u.status, variant: u.variant ?? null, attributes: u.attributes ?? {}, fields: u.fields ?? {} });

// unit_id is unique across all pools, so an auto-generated id can clash with another pool's units.
const UNIT_ID_TAKEN = 'A unit_id is already used (unit ids are unique across all pools). Choose a different unit_prefix or unit_id.';

function formatUnit(u: any, reservations: Array<{ from_datetime: string; to_datetime: string }> = []) {
  const { current_status, status_till } = computeCurrentStatus(
    u.status,
    u.status_till ? new Date(u.status_till) : null,
    (u.block_bookings as any[]) || [],
    reservations,
  );
  return {
    unit_id: u.unit_id,
    status: u.status,
    current_status,
    status_till,
    variant: u.variant,
    attributes: u.attributes,
    fields: u.fields ?? {},
    block_bookings: u.block_bookings || [],
    assigned_to: u.assigned_to,
    assigned_at: u.assigned_at,
    estimated_release: u.estimated_release,
    last_released_at: u.last_released_at,
  };
}

// Each day has an object with `hours`: a list of [start, end] open-hour pairs.  Empty list = closed.
const openHoursPeriodSchema = z.tuple([z.string(), z.string()]);
const dayHoursSchema = z.object({ hours: z.array(openHoursPeriodSchema) });
const weeklyTemplateSchema = z.object({
  monday: dayHoursSchema.optional(),
  tuesday: dayHoursSchema.optional(),
  wednesday: dayHoursSchema.optional(),
  thursday: dayHoursSchema.optional(),
  friday: dayHoursSchema.optional(),
  saturday: dayHoursSchema.optional(),
  sunday: dayHoursSchema.optional(),
});

const renewableResourcePoolSchema = z.object({
  organization_id: z.number(),
  pool_name: z.string(),
  resource_type: z.enum(['BED', 'EQUIPMENT', 'ROOM', 'DEVICE', 'VEHICLE']),
  department: z.string().optional(),
  ward_id: z.number().int().positive().nullable().optional(), // optional Ward catalog id, same as /api/pools
  location: z.string().optional(),
  total_capacity: z.number(),
  weekly_template: weeklyTemplateSchema.optional(),
  unit_prefix: z.string().optional(),
  default_variant: z.string().optional(),
  default_attributes: z.any().optional(),
  unit_fields: unitFieldsSchema.optional(), // custom fields every unit of this pool carries
  metadata: z.any().optional(),
});

// PUT /api/resources/pools/:pool_id — descriptive fields only (capacity and weekly_template have their own endpoints).
const updateRenewablePoolSchema = z.object({
  pool_name: z.string().min(1).optional(),
  department: z.string().nullable().optional(),
  ward_id: z.number().int().positive().nullable().optional(), // null clears it
  location: z.string().nullable().optional(),
  status: z.enum(['OPERATIONAL', 'MAINTENANCE', 'DECOMMISSIONED']).optional(),
  unit_fields: unitFieldsSchema.optional(), // replaces the list; units are re-mapped (409 if a value no longer fits)
}).strict();

const updateCapacitySchema = z.object({
  total_capacity: z.number(),
  reason: z.string().optional(),
  effective_from: z.string().optional(),
});

const updateUnitSchema = z.object({
  variant: z.string().optional(),
  attributes: z.any().optional(),
  status: z.string().optional(),
  status_till: z.string().optional().nullable(),
  block_bookings: z.array(blockBookingSchema).optional(),
  fields: z.record(z.any()).optional(), // partial: only the keys sent change; null clears a value
  reason: z.string().optional(),
});

export async function createRenewablePool(req: Request, res: Response) {
  try {
    const validatedData = renewableResourcePoolSchema.parse(req.body);
    const wardError = await checkWardInOrganization(validatedData.ward_id, validatedData.organization_id);
    if (wardError) return res.status(400).json({ error: wardError });
    
    // Auto-generate pool_id if not provided
    const pool_id = `${validatedData.unit_prefix || validatedData.resource_type}-${validatedData.resource_type}-${Math.floor(100 + Math.random() * 900)}`;

    const pool = await prisma.$transaction(async tx => {
    const pool = await tx.renewableResourcePool.create({
      data: {
        organization_id: validatedData.organization_id,
        pool_id: pool_id,
        pool_name: validatedData.pool_name,
        resource_type: validatedData.resource_type,
        department: validatedData.department,
        ward_id: validatedData.ward_id ?? null,
        ward: await resolveWardName(validatedData.ward_id),
        location: validatedData.location,
        total_capacity: validatedData.total_capacity,
        weekly_template: validatedData.weekly_template || {},
        unit_fields: validatedData.unit_fields ?? [],
        status: "OPERATIONAL",
        metadata: {
          ...(validatedData.metadata || {}),
          unit_prefix: validatedData.unit_prefix || validatedData.resource_type,
          default_variant: validatedData.default_variant || "STANDARD",
          default_attributes: validatedData.default_attributes || {},
        },
      },
    });

    // Auto-generate units based on total_capacity and unit_prefix
    const unitsData = [];
    const prefix = validatedData.unit_prefix || validatedData.resource_type;
    for (let i = 1; i <= validatedData.total_capacity; i++) {
      unitsData.push({
        pool_id: pool.id,
        unit_id: `${prefix}-${i.toString().padStart(2, '0')}`,
        status: "AVAILABLE",
        variant: validatedData.default_variant || "STANDARD",
        attributes: validatedData.default_attributes || {},
        fields: defaultUnitFieldValues(readUnitFields(validatedData.unit_fields)) as any,
      });
    }

    await tx.resourceUnit.createMany({
      data: unitsData
    });
    await recordResourceEvents(tx, req, [
      { organization_id: pool.organization_id, pool_id: pool.pool_id, event_type: 'POOL_CREATED',
        details: { pool_name: pool.pool_name, resource_type: pool.resource_type, total_capacity: pool.total_capacity, department: pool.department, ward_id: pool.ward_id, location: pool.location, unit_fields: pool.unit_fields } },
      ...unitsData.map(u => ({ organization_id: pool.organization_id, pool_id: pool.pool_id, unit_id: u.unit_id, event_type: 'UNIT_CREATED' as const,
        details: { source: 'pool_created', ...unitSnapshot(u) } })),
    ]);
    return pool;
    });

    const createdUnits = await prisma.resourceUnit.findMany({
      where: { pool_id: pool.id },
      take: 2 // Return only first 2 as per example
    });

    res.status(201).json({
      pool_type: 'renewable_resource_pool',
      pool_id: pool.pool_id,
      pool_name: pool.pool_name,
      resource_type: pool.resource_type,
      department: pool.department,
      ward_id: pool.ward_id,
      ward: pool.ward,
      location: pool.location,
      total_capacity: pool.total_capacity,
      in_use: 0,
      available: pool.total_capacity,
      in_maintenance: 0,
      utilization_rate: 0.0,
      status: pool.status,
      resources: createdUnits.map(u => u.unit_id),
      weekly_template: pool.weekly_template || {},
      reservations: pool.reservations || [],
      unit_fields: pool.unit_fields ?? [],
      units_preview: createdUnits.map((u) => ({
        unit_id: u.unit_id,
        status: u.status,
        variant: u.variant,
        attributes: u.attributes,
        fields: u.fields ?? {},
      })),
      metadata: pool.metadata,
    });
    markPlanningDirty(pool.organization_id);
  } catch (err: any) {
    if (err.name === 'ZodError') return res.status(400).json({ error: err.issues.map((i: any) => i.message).join(', ') });
    if (err?.code === 'P2002') return res.status(409).json({ error: UNIT_ID_TAKEN });
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
}

export async function getRenewablePools(req: Request, res: Response) {
  try {
    const { resource_type, department, status, orgId } = req.query;
    
    const where: any = { ...getOrgFilter(req) };
    if (resource_type) where.resource_type = resource_type as string;
    if (department) where.department = department as string;
    if (req.query.ward_id) where.ward_id = Number(req.query.ward_id);
    if (status) where.status = status as string;

    const pools = await prisma.renewableResourcePool.findMany({
      where,
      include: {
        units: { select: { unit_id: true, status: true } },
        _count: { select: { units: true } }
      }
    });

    const response = pools.map((p: any) => {
      const stats = { AVAILABLE: 0, IN_USE: 0, MAINTENANCE: 0 };
      (p.units as Array<{ unit_id: string; status: string }>).forEach(u => {
        if (u.status in stats) (stats as any)[u.status]++;
      });

      const totalUnits = p._count.units;
      const capacity = typeof p.total_capacity === 'number' ? p.total_capacity : totalUnits;
      const denom = capacity > 0 ? capacity : totalUnits > 0 ? totalUnits : 1;
      const utilization_rate = denom > 0 ? (stats.IN_USE / denom) : 0;

      return {
        pool_type: 'renewable_resource_pool',
        pool_id: p.pool_id,
        pool_name: p.pool_name,
        resource_type: p.resource_type,
        department: p.department,
        ward_id: p.ward_id,
        ward: p.ward,
        location: p.location,
        total_capacity: capacity,
        unit_count: totalUnits,
        resources: (p.units as Array<{ unit_id: string }>).map(u => u.unit_id),
        in_use: stats.IN_USE,
        available: stats.AVAILABLE,
        in_maintenance: stats.MAINTENANCE,
        utilization_rate: parseFloat(utilization_rate.toFixed(2)),
        status: p.status,
        weekly_template: p.weekly_template || {},
        unit_fields: p.unit_fields ?? [],
        reservations: p.reservations || [],
        metadata: p.metadata
      };
    });

    res.json(response);
  } catch (err: any) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
}

export async function addUnitsToPool(req: Request, res: Response) {
  try {
    const pool_id = req.params.pool_id as string;
    const { units } = z.object({ units: z.array(resourceUnitSchema) }).parse(req.body);

    const pool = await prisma.renewableResourcePool.findUnique({
      where: { pool_id: pool_id }
    });

    if (!pool) return res.status(404).json({ error: 'Pool not found' });

    const previous_capacity = pool.total_capacity;

    const definitions = readUnitFields(pool.unit_fields);
    const fieldErrors: string[] = [];
    const unitsData = units.map(u => {
      const { values, errors } = mergeUnitFieldValues(definitions, {}, u.fields);
      errors.forEach(error => fieldErrors.push(`${u.unit_id}: ${error}`));
      return {
        pool_id: pool.id,
        unit_id: u.unit_id,
        status: u.status || "AVAILABLE",
        variant: u.variant || "STANDARD",
        attributes: u.attributes || {},
        fields: values as any,
      };
    });
    if (fieldErrors.length) return res.status(400).json({ error: fieldErrors.join('; ') });

    const new_total_capacity = previous_capacity + units.length;

    const updatedPool = await prisma.$transaction(async tx => {
      await tx.resourceUnit.createMany({ data: unitsData });
      const updated = await tx.renewableResourcePool.update({
        where: { id: pool.id },
        data: { total_capacity: new_total_capacity }
      });
      await recordResourceEvents(tx, req, [
        ...unitsData.map(u => ({ organization_id: pool.organization_id, pool_id: pool.pool_id, unit_id: u.unit_id, event_type: 'UNIT_CREATED' as const,
          details: { source: 'units_added', ...unitSnapshot(u) } })),
        { organization_id: pool.organization_id, pool_id: pool.pool_id, event_type: 'POOL_CAPACITY_CHANGED',
          changes: { total_capacity: { from: previous_capacity, to: new_total_capacity } }, details: { units_added: unitsData.map(u => u.unit_id) } },
      ]);
      return updated;
    });

    // Recalculate stats
    const allUnits = await prisma.resourceUnit.groupBy({
      by: ['status'],
      where: { pool_id: pool.id },
      _count: true
    });

    const stats = { AVAILABLE: 0, IN_USE: 0, MAINTENANCE: 0 };
    allUnits.forEach((u: any) => { if (u.status in stats) (stats as any)[u.status] = u._count; });

    res.json({
      pool_type: 'renewable_resource_pool',
      pool_id: updatedPool.pool_id,
      pool_name: updatedPool.pool_name,
      total_capacity: updatedPool.total_capacity,
      previous_capacity: previous_capacity,
      in_use: stats.IN_USE,
      available: stats.AVAILABLE,
      utilization_rate: parseFloat((stats.IN_USE / updatedPool.total_capacity).toFixed(3)),
      units_added: unitsData,
      sync_triggered: true,
      metadata: updatedPool.metadata
    });
    markPlanningDirty(pool.organization_id);
  } catch (err: any) {
    if (err.name === 'ZodError') return res.status(400).json({ error: err.issues.map((i: any) => i.message).join(', ') });
    if (err?.code === 'P2002') return res.status(409).json({ error: UNIT_ID_TAKEN });
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
}

export async function updateRenewablePool(req: Request, res: Response) {
  try {
    const pool_id = req.params.pool_id as string;
    const data = updateRenewablePoolSchema.parse(req.body);
    const existing = await prisma.renewableResourcePool.findUnique({ where: { pool_id } });
    const org = getOrgFilter(req);
    if (!existing || (org.organization_id !== undefined && org.organization_id !== existing.organization_id)) {
      return res.status(404).json({ error: 'Pool not found' });
    }
    const updateData: Record<string, unknown> = {};
    if (data.pool_name !== undefined) updateData.pool_name = data.pool_name;
    if (data.department !== undefined) updateData.department = data.department;
    if (data.location !== undefined) updateData.location = data.location;
    if (data.status !== undefined) updateData.status = data.status;
    if (data.ward_id !== undefined) {
      const wardError = await checkWardInOrganization(data.ward_id, existing.organization_id);
      if (wardError) return res.status(400).json({ error: wardError });
      updateData.ward_id = data.ward_id;
      updateData.ward = await resolveWardName(data.ward_id);
    }
    let unitUpdates: Array<{ id: number; unit_id: string; before: unknown; fields: any }> = [];
    if (data.unit_fields !== undefined) {
      const definitions = readUnitFields(data.unit_fields);
      const units = await prisma.resourceUnit.findMany({ where: { pool_id: existing.id }, select: { id: true, unit_id: true, fields: true } });
      const conflicts: string[] = [];
      unitUpdates = units.map(unit => {
        const remapped = remapUnitFieldValues(definitions, unit.fields);
        remapped.conflicts.forEach(key => conflicts.push(`${unit.unit_id}.${key} = ${JSON.stringify((unit.fields as any)?.[key])}`));
        return { id: unit.id, unit_id: unit.unit_id, before: unit.fields, fields: remapped.values };
      });
      if (conflicts.length) {
        return res.status(409).json({
          error: `Existing unit values don't fit the new unit_fields: ${conflicts.slice(0, 10).join(', ')}${conflicts.length > 10 ? ` (+${conflicts.length - 10} more)` : ''}. Clear or change them first (PATCH /api/resources/units/{unit_id}).`,
        });
      }
      updateData.unit_fields = data.unit_fields;
    }
    const pool = await prisma.$transaction(async tx => {
      for (const unit of unitUpdates) await tx.resourceUnit.update({ where: { id: unit.id }, data: { fields: unit.fields } });
      const updated = await tx.renewableResourcePool.update({ where: { id: existing.id }, data: updateData });
      await recordResourceEvents(tx, req, [
        { organization_id: existing.organization_id, pool_id: existing.pool_id, event_type: 'POOL_UPDATED',
          changes: diffValues(existing as any, updated as any, Object.keys(updateData)) },
        ...unitUpdates.map(unit => ({ organization_id: existing.organization_id, pool_id: existing.pool_id, unit_id: unit.unit_id,
          event_type: 'UNIT_FIELDS_REMAPPED' as const, changes: diffValues({ fields: unit.before ?? {} }, { fields: unit.fields }, ['fields']) })),
      ]);
      return updated;
    });
    res.json({
      pool_type: 'renewable_resource_pool',
      pool_id: pool.pool_id,
      pool_name: pool.pool_name,
      resource_type: pool.resource_type,
      department: pool.department,
      ward_id: pool.ward_id,
      ward: pool.ward,
      location: pool.location,
      total_capacity: pool.total_capacity,
      status: pool.status,
      weekly_template: pool.weekly_template || {},
      unit_fields: pool.unit_fields ?? [],
      metadata: pool.metadata,
    });
    markPlanningDirty(pool.organization_id);
  } catch (err: any) {
    if (err.name === 'ZodError') return res.status(400).json({ error: err.issues.map((i: any) => i.message).join(', ') });
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
}

export async function getRenewablePoolById(req: Request, res: Response) {
  try {
    const pool_id = req.params.pool_id as string;
    const pool = await prisma.renewableResourcePool.findUnique({
      where: { pool_id: pool_id },
      include: {
        units: { include: { reservations: { where: { status: 'ACTIVE' } } } },
      },
    });

    if (!pool) return res.status(404).json({ error: 'Pool not found' });

    const stats = { AVAILABLE: 0, IN_USE: 0, MAINTENANCE: 0, RESERVED: 0, BLOCKED: 0 };
    pool.units.forEach(u => {
      const { current_status } = computeCurrentStatus(
        u.status, u.status_till ? new Date(u.status_till) : null,
        (u.block_bookings as any[]) || [], u.reservations,
      );
      if (current_status in stats) (stats as any)[current_status]++;
    });

    const capacity = typeof pool.total_capacity === 'number' ? pool.total_capacity : pool.units.length;
    const denom = capacity > 0 ? capacity : pool.units.length > 0 ? pool.units.length : 1;
    const utilization_rate = denom > 0 ? (stats.IN_USE / denom) : 0;

    res.json({
      pool_type: 'renewable_resource_pool',
      pool_id: pool.pool_id,
      pool_name: pool.pool_name,
      resource_type: pool.resource_type,
      department: pool.department,
      ward_id: pool.ward_id,
      ward: pool.ward,
      location: pool.location,
      total_capacity: capacity,
      unit_count: pool.units.length,
      in_use: stats.IN_USE,
      available: stats.AVAILABLE,
      in_maintenance: stats.MAINTENANCE,
      utilization_rate: parseFloat(utilization_rate.toFixed(2)),
      status: pool.status,
      resources: pool.units.map(u => u.unit_id),
      weekly_template: pool.weekly_template || {},
      unit_fields: pool.unit_fields ?? [],
      reservations: pool.reservations || [],
      health: {
        maintenance_status: stats.MAINTENANCE > 0 ? "ATTENTION" : "OPTIMAL",
        avg_turnover_minutes: 14.2, // Mocked
        projected_load_24h: 0.92, // Mocked
        queue_length: 1 // Mocked
      },
      units: pool.units.map(u => formatUnit(u, (u as any).reservations || [])),
      metadata: pool.metadata
    });
  } catch (err: any) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
}

export async function updatePoolCapacity(req: Request, res: Response) {
  try {
    const pool_id = req.params.pool_id as string;
    const { total_capacity, reason, effective_from } = updateCapacitySchema.parse(req.body);

    const pool = await prisma.renewableResourcePool.findUnique({
      where: { pool_id: pool_id },
      include: { units: true },
    });

    if (!pool) return res.status(404).json({ error: 'Pool not found' });

    const previous_capacity = pool.total_capacity;
    const currentUnitCount = pool.units.length;

    if (total_capacity < 0) {
      return res.status(400).json({ error: 'total_capacity must be >= 0' });
    }

    const delta = total_capacity - currentUnitCount;
    let units_added: string[] = [];
    let units_removed: string[] = [];

    if (delta > 0) {
      const meta = (pool.metadata as any) || {};
      const inferredPrefix =
        typeof meta.unit_prefix === 'string'
          ? meta.unit_prefix
          : typeof pool.units[0]?.unit_id === 'string'
            ? String(pool.units[0].unit_id).split('-')[0]
            : pool.resource_type;

      const defaultVariant = typeof meta.default_variant === 'string' ? meta.default_variant : 'STANDARD';
      const defaultAttrs = meta.default_attributes ?? {};

      const parseSuffix = (id: string) => {
        const parts = id.split('-');
        const last = parts[parts.length - 1] ?? '';
        const n = Number(last);
        return Number.isFinite(n) ? n : null;
      };

      const maxSuffix = pool.units.reduce((mx, u) => {
        if (typeof u.unit_id !== 'string') return mx;
        const n = parseSuffix(u.unit_id);
        if (n === null) return mx;
        return Math.max(mx, n);
      }, 0);

      const start = maxSuffix + 1;
      const newUnits = Array.from({ length: delta }, (_, i) => {
        const n = start + i;
        const unitId = `${inferredPrefix}-${String(n).padStart(2, '0')}`;
        units_added.push(unitId);
        return {
          pool_id: pool.id,
          unit_id: unitId,
          status: 'AVAILABLE',
          variant: defaultVariant,
          attributes: defaultAttrs,
          fields: defaultUnitFieldValues(readUnitFields(pool.unit_fields)) as any,
        };
      });

      await prisma.$transaction(async tx => {
        await tx.resourceUnit.createMany({ data: newUnits });
        await recordResourceEvents(tx, req, newUnits.map(u => ({ organization_id: pool.organization_id, pool_id: pool.pool_id, unit_id: u.unit_id,
          event_type: 'UNIT_CREATED' as const, details: { source: 'capacity_increase', ...unitSnapshot(u) }, reason: reason ?? null })));
      });
    } else if (delta < 0) {
      const toRemove = -delta;
      const removable = pool.units
        .filter((u) => u.status === 'AVAILABLE')
        .sort((a, b) => String(b.unit_id).localeCompare(String(a.unit_id)));

      if (removable.length < toRemove) {
        return res.status(409).json({
          error: `Cannot reduce capacity to ${total_capacity}. ${toRemove} unit(s) must be removed but only ${removable.length} unit(s) are AVAILABLE.`,
        });
      }

      const removing = removable.slice(0, toRemove);
      units_removed = removing.map((u) => u.unit_id);
      await prisma.$transaction(async tx => {
        await tx.resourceUnit.deleteMany({
          where: { id: { in: removing.map((u) => u.id) } },
        });
        await recordResourceEvents(tx, req, removing.map(u => ({ organization_id: pool.organization_id, pool_id: pool.pool_id, unit_id: u.unit_id,
          event_type: 'UNIT_REMOVED' as const, details: { source: 'capacity_decrease', ...unitSnapshot(u) }, reason: reason ?? null })));
      });
    }

    const updatedPool = await prisma.$transaction(async tx => {
    const updated = await tx.renewableResourcePool.update({
      where: { id: pool.id },
      data: {
        total_capacity: total_capacity,
        metadata: {
          ...(((pool.metadata as any) || {}) as any),
          lastModifiedBy: (req as any).user?.email || 'system',
          changeReason: reason,
          capacityEffectiveFrom: effective_from,
        },
      },
    });
    await recordResourceEvents(tx, req, previous_capacity === total_capacity ? [] : [{
      organization_id: pool.organization_id, pool_id: pool.pool_id, event_type: 'POOL_CAPACITY_CHANGED',
      changes: { total_capacity: { from: previous_capacity, to: total_capacity } },
      details: { units_added, units_removed, effective_from: effective_from ?? null }, reason: reason ?? null,
    }]);
    return updated;
    });

    const byStatus = await prisma.resourceUnit.groupBy({
      by: ['status'],
      where: { pool_id: pool.id },
      _count: true,
    });

    const stats = { AVAILABLE: 0, IN_USE: 0, MAINTENANCE: 0 };
    byStatus.forEach((u: any) => {
      if (u.status in stats) (stats as any)[u.status] = u._count;
    });

    const denom = updatedPool.total_capacity > 0 ? updatedPool.total_capacity : 1;

    res.json({
      pool_type: 'renewable_resource_pool',
      pool_id: updatedPool.pool_id,
      pool_name: updatedPool.pool_name,
      resource_type: updatedPool.resource_type,
      total_capacity: updatedPool.total_capacity,
      previous_capacity: previous_capacity,
      in_use: stats.IN_USE,
      available: stats.AVAILABLE,
      in_maintenance: stats.MAINTENANCE,
      utilization_rate: parseFloat((stats.IN_USE / denom).toFixed(3)),
      sync_triggered: true,
      affected_workflows: ["STAFF-ROSTER-ICU-2026W22", "STAFF-ROSTER-ICU-2026W23"], // Mocked
      units_added,
      units_removed,
      metadata: updatedPool.metadata
    });
    markPlanningDirty(pool.organization_id);
  } catch (err: any) {
    if (err.name === 'ZodError') return res.status(400).json({ error: err.issues.map((i: any) => i.message).join(', ') });
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
}

export async function getPoolHealth(req: Request, res: Response) {
  try {
    const pool_id = req.params.pool_id as string;
    const pool = await prisma.renewableResourcePool.findUnique({
      where: { pool_id: pool_id },
      include: {
        units: true
      }
    });

    if (!pool) return res.status(404).json({ error: 'Pool not found' });

    const inMaintenance = pool.units.filter(u => u.status === 'MAINTENANCE').length;
    const inUse = pool.units.filter(u => u.status === 'IN_USE').length;
    const utilization = pool.units.length > 0 ? (inUse / pool.units.length) : 0;

    res.json({
      pool_type: 'renewable_resource_pool',
      pool_id: pool.pool_id,
      pool_name: pool.pool_name,
      resource_type: pool.resource_type,
      current_utilization: parseFloat(utilization.toFixed(2)),
      maintenance: {
        status: inMaintenance > 0 ? "ATTENTION" : "OPTIMAL",
        units_in_maintenance: inMaintenance,
        next_scheduled: "2026-05-28T06:00:00Z" // Mocked
      },
      turnover: {
        avg_minutes: 14.2,
        median_minutes: 12.0,
        p95_minutes: 22.5
      },
      projections: {
        load_6h: 0.85,
        load_12h: 0.88,
        load_24h: 0.92,
        expected_assignments_24h: 5,
        expected_releases_24h: 2
      },
      alerts: [
        {
          severity: "WARNING",
          message: "Projected 24h load exceeds 90% threshold",
          triggered_at: new Date().toISOString()
        }
      ]
    });
  } catch (err: any) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
}

export async function updateUnit(req: Request, res: Response) {
  try {
    const unit_id = req.params.unit_id as string;
    const validatedData = updateUnitSchema.parse(req.body);

    const unit = await prisma.resourceUnit.findUnique({
      where: { unit_id },
      include: { reservations: { where: { status: 'ACTIVE' } } },
    });

    if (!unit) return res.status(404).json({ error: 'Unit not found' });

    let fields: any;
    if (validatedData.fields !== undefined) {
      const unitPool = await prisma.renewableResourcePool.findUnique({ where: { id: unit.pool_id }, select: { unit_fields: true } });
      const merged = mergeUnitFieldValues(readUnitFields(unitPool?.unit_fields), unit.fields, validatedData.fields);
      if (merged.errors.length) return res.status(400).json({ error: merged.errors.join('; ') });
      fields = merged.values;
    }

    const updatedUnit = await prisma.$transaction(async tx => {
    const updated = await tx.resourceUnit.update({
      where: { id: unit.id },
      data: {
        fields,
        variant: validatedData.variant,
        attributes: validatedData.attributes,
        status: validatedData.status,
        status_till: validatedData.status_till !== undefined
          ? (validatedData.status_till ? new Date(validatedData.status_till) : null)
          : undefined,
        block_bookings: validatedData.block_bookings !== undefined
          ? (validatedData.block_bookings as any)
          : undefined,
        assigned_to: validatedData.status === 'MAINTENANCE' ? null : undefined,
      },
      include: { reservations: { where: { status: 'ACTIVE' } } },
    });
    const unitPoolRow = await tx.renewableResourcePool.findUnique({ where: { id: unit.pool_id }, select: { organization_id: true, pool_id: true } });
    if (unitPoolRow) {
      await recordResourceEvents(tx, req, [{
        organization_id: unitPoolRow.organization_id, pool_id: unitPoolRow.pool_id, unit_id: unit.unit_id, event_type: 'UNIT_UPDATED',
        changes: diffValues(unit as any, updated as any, ['status', 'status_till', 'variant', 'attributes', 'fields', 'block_bookings', 'assigned_to']),
        reason: validatedData.reason ?? null,
      }]);
    }
    return updated;
    });

    const pool = await prisma.renewableResourcePool.findUnique({ where: { id: updatedUnit.pool_id } });
    const formatted = formatUnit(updatedUnit, updatedUnit.reservations);

    res.json({
      ...formatted,
      pool_id: pool?.pool_id,
      reason: validatedData.reason,
      metadata: { updatedAt: updatedUnit.updated_at, lastModifiedBy: (req as any).user?.email || 'system' },
    });
    if (pool) markPlanningDirty(pool.organization_id);
  } catch (err: any) {
    if (err.name === 'ZodError') return res.status(400).json({ error: err.issues.map((i: any) => i.message).join(', ') });
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
}

export async function updateWeeklyTemplate(req: Request, res: Response) {
  try {
    const pool_id = req.params.pool_id as string;
    const { weekly_template } = z.object({ weekly_template: weeklyTemplateSchema }).parse(req.body);

    const pool = await prisma.renewableResourcePool.findUnique({
      where: { pool_id: pool_id }
    });
    if (!pool) return res.status(404).json({ error: 'Pool not found' });

    const updatedPool = await prisma.$transaction(async tx => {
      const updated = await tx.renewableResourcePool.update({ where: { id: pool.id }, data: { weekly_template } });
      await recordResourceEvents(tx, req, [{ organization_id: pool.organization_id, pool_id: pool.pool_id, event_type: 'POOL_HOURS_UPDATED' as const,
        changes: diffValues(pool as any, updated as any, ['weekly_template']) }].filter(e => Object.keys(e.changes).length));
      return updated;
    });

    res.json({
      pool_type: 'renewable_resource_pool',
      pool_id: updatedPool.pool_id,
      pool_name: updatedPool.pool_name,
      weekly_template: updatedPool.weekly_template,
      message: 'Weekly template updated successfully'
    });
    markPlanningDirty(pool.organization_id);
  } catch (err: any) {
    if (err.name === 'ZodError') return res.status(400).json({ error: err.issues.map((i: any) => i.message).join(', ') });
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
}

// ── Unit reservations ─────────────────────────────────────────────────────────

const reservationDetails = (r: { reservation_id: string; from_datetime: string; to_datetime: string; reason: string | null; reference_id: string | null; status: string }) =>
  ({ reservation_id: r.reservation_id, from_datetime: r.from_datetime, to_datetime: r.to_datetime, reason: r.reason, reference_id: r.reference_id, status: r.status });

export async function createUnitReservation(req: Request, res: Response) {
  try {
    const unit_id = req.params.unit_id as string;
    const data = unitReservationSchema.parse(req.body);

    const unit = await prisma.resourceUnit.findUnique({ where: { unit_id }, include: { pool: { select: { organization_id: true, pool_id: true } } } });
    if (!unit) return res.status(404).json({ error: 'Unit not found' });

    const reservation = await prisma.$transaction(async tx => {
    const reservation = await tx.resourceUnitReservation.create({
      data: {
        reservation_id: randomUUID(),
        unit_id: unit.id,
        from_datetime: data.from_datetime,
        to_datetime: data.to_datetime,
        reason: data.reason,
        reference_id: data.reference_id,
        status: 'ACTIVE',
      },
    });
    await recordResourceEvents(tx, req, [{ organization_id: unit.pool.organization_id, pool_id: unit.pool.pool_id, unit_id: unit.unit_id,
      event_type: 'UNIT_RESERVATION_CREATED', details: reservationDetails(reservation), reason: reservation.reason }]);
    return reservation;
    });

    res.status(201).json({ success: true, data: reservation });
    markPlanningDirty((req as any).user.organization_id);
  } catch (err: any) {
    if (err.name === 'ZodError') return res.status(400).json({ error: err.issues.map((i: any) => i.message).join(', ') });
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
}

export async function getUnitReservations(req: Request, res: Response) {
  try {
    const unit_id = req.params.unit_id as string;
    const unit = await prisma.resourceUnit.findUnique({ where: { unit_id } });
    if (!unit) return res.status(404).json({ error: 'Unit not found' });

    const { status } = req.query;
    const reservations = await prisma.resourceUnitReservation.findMany({
      where: { unit_id: unit.id, ...(status ? { status: status as string } : {}) },
      orderBy: { from_datetime: 'asc' },
    });

    res.json({ success: true, data: reservations });
  } catch (err: any) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
}

export async function getUnitReservationById(req: Request, res: Response) {
  try {
    const reservation_id = req.params.reservation_id as string;
    const reservation = await prisma.resourceUnitReservation.findUnique({ where: { reservation_id } });
    if (!reservation) return res.status(404).json({ error: 'Reservation not found' });
    res.json({ success: true, data: reservation });
  } catch (err: any) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
}

export async function updateUnitReservation(req: Request, res: Response) {
  try {
    const reservation_id = req.params.reservation_id as string;
    const data = unitReservationSchema.partial().extend({ status: z.enum(['ACTIVE','CANCELLED']).optional() }).parse(req.body);

    const existing = await prisma.resourceUnitReservation.findUnique({ where: { reservation_id }, include: { unit: { include: { pool: { select: { organization_id: true, pool_id: true } } } } } });
    if (!existing) return res.status(404).json({ error: 'Reservation not found' });

    const updated = await prisma.$transaction(async tx => {
      const row = await tx.resourceUnitReservation.update({ where: { reservation_id }, data });
      await recordResourceEvents(tx, req, [{ organization_id: existing.unit.pool.organization_id, pool_id: existing.unit.pool.pool_id, unit_id: existing.unit.unit_id,
        event_type: 'UNIT_RESERVATION_UPDATED', changes: diffValues(existing as any, row as any, Object.keys(data)), details: { reservation_id } }]);
      return row;
    });

    res.json({ success: true, data: updated });
    markPlanningDirty((req as any).user.organization_id);
  } catch (err: any) {
    if (err.name === 'ZodError') return res.status(400).json({ error: err.issues.map((i: any) => i.message).join(', ') });
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
}

export async function deleteUnitReservation(req: Request, res: Response) {
  try {
    const reservation_id = req.params.reservation_id as string;
    const existing = await prisma.resourceUnitReservation.findUnique({ where: { reservation_id }, include: { unit: { include: { pool: { select: { organization_id: true, pool_id: true } } } } } });
    if (!existing) return res.status(404).json({ error: 'Reservation not found' });

    await prisma.$transaction(async tx => {
      await tx.resourceUnitReservation.delete({ where: { reservation_id } });
      await recordResourceEvents(tx, req, [{ organization_id: existing.unit.pool.organization_id, pool_id: existing.unit.pool.pool_id, unit_id: existing.unit.unit_id,
        event_type: 'UNIT_RESERVATION_DELETED', details: reservationDetails(existing) }]);
    });
    res.json({ success: true, message: 'Reservation deleted' });
    markPlanningDirty((req as any).user.organization_id);
  } catch (err: any) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
}

// ── Pool-level reservations (legacy JSON blob) ────────────────────────────────

const reservationSchema = z.object({
  resource_id: z.string(),
  start: z.string(),
  end: z.string(),
  type: z.string(),
});

export async function getReservations(req: Request, res: Response) {
  try {
    const pool_id = req.params.pool_id as string;
    const pool = await prisma.renewableResourcePool.findUnique({ where: { pool_id } });
    if (!pool) return res.status(404).json({ error: 'Pool not found' });
    res.json({ pool_id: pool.pool_id, reservations: pool.reservations || [] });
  } catch (err: any) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
}

export async function createReservation(req: Request, res: Response) {
  try {
    const pool_id = req.params.pool_id as string;
    const pool = await prisma.renewableResourcePool.findUnique({ where: { pool_id } });
    if (!pool) return res.status(404).json({ error: 'Pool not found' });

    const data = reservationSchema.parse(req.body);
    const newReservation = { id: randomUUID(), ...data };

    const existing = (pool.reservations as any[]) || [];
    const updated = await prisma.$transaction(async tx => {
      const row = await tx.renewableResourcePool.update({ where: { id: pool.id }, data: { reservations: [...existing, newReservation] } });
      const unit = await tx.resourceUnit.findFirst({ where: { pool_id: pool.id, unit_id: data.resource_id }, select: { unit_id: true } });
      await recordResourceEvents(tx, req, [{ organization_id: pool.organization_id, pool_id: pool.pool_id, unit_id: unit?.unit_id ?? null,
        event_type: 'POOL_RESERVATION_CREATED', details: newReservation }]);
      return row;
    });

    res.status(201).json({ success: true, reservation: newReservation, reservations: updated.reservations, message: 'Reservation created successfully' });
    markPlanningDirty(pool.organization_id);
  } catch (err: any) {
    if (err.name === 'ZodError') return res.status(400).json({ error: err.issues.map((i: any) => i.message).join(', ') });
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
}

export async function deleteReservation(req: Request, res: Response) {
  try {
    const pool_id = req.params.pool_id as string;
    const reservation_id = req.params.reservation_id as string;
    const pool = await prisma.renewableResourcePool.findUnique({ where: { pool_id } });
    if (!pool) return res.status(404).json({ error: 'Pool not found' });

    const existing = (pool.reservations as Array<{ id: string }>) || [];
    if (!existing.find(r => r.id === reservation_id)) {
      return res.status(404).json({ error: 'Reservation not found' });
    }

    const removed = existing.find(r => r.id === reservation_id) as any;
    const updated = await prisma.$transaction(async tx => {
      const row = await tx.renewableResourcePool.update({ where: { id: pool.id }, data: { reservations: existing.filter(r => r.id !== reservation_id) } });
      const unit = removed?.resource_id
        ? await tx.resourceUnit.findFirst({ where: { pool_id: pool.id, unit_id: String(removed.resource_id) }, select: { unit_id: true } })
        : null;
      await recordResourceEvents(tx, req, [{ organization_id: pool.organization_id, pool_id: pool.pool_id, unit_id: unit?.unit_id ?? null,
        event_type: 'POOL_RESERVATION_DELETED', details: removed ?? { id: reservation_id } }]);
      return row;
    });

    res.json({ success: true, reservations: updated.reservations, message: 'Reservation deleted successfully' });
    markPlanningDirty(pool.organization_id);
  } catch (err: any) {
    res.status(500).json({ error: 'An unexpected error occurred' });
  }
}

// ── Change events ─────────────────────────────────────────────────────────────

const eventQuerySchema = z.object({
  from: z.string().optional(),
  to: z.string().optional(),
  event_type: z.string().optional(), // one or comma-separated
  unit_id: z.string().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(500).default(50),
  orgId: z.any().optional(),
}).strict();

async function listResourceEvents(req: Request, res: Response, scope: { organization_id: number; pool_id?: string; unit_id?: string }) {
  const query = eventQuerySchema.parse(req.query);
  const types = query.event_type ? query.event_type.split(',').map(t => t.trim()).filter(Boolean) : [];
  const unknown = types.filter(t => !(RESOURCE_EVENT_TYPES as readonly string[]).includes(t));
  if (unknown.length) throw new EventQueryError(`Unknown event_type: ${unknown.join(', ')} (known: ${RESOURCE_EVENT_TYPES.join(', ')})`);
  const occurred_at = eventRange(query.from, query.to);
  const where: Prisma.ResourceEventWhereInput = {
    organization_id: scope.organization_id,
    ...(scope.pool_id ? { pool_id: scope.pool_id } : {}),
    ...(scope.unit_id ? { unit_id: scope.unit_id } : query.unit_id ? { unit_id: query.unit_id } : {}),
    ...(types.length ? { event_type: { in: types } } : {}),
    ...(Object.keys(occurred_at).length ? { occurred_at } : {}),
  };
  const [events, total] = await Promise.all([
    prisma.resourceEvent.findMany({ where, orderBy: [{ occurred_at: 'desc' }, { id: 'asc' }], skip: (query.page - 1) * query.limit, take: query.limit }),
    prisma.resourceEvent.count({ where }),
  ]);
  res.json({
    success: true,
    data: events,
    pagination: { total, page: query.page, limit: query.limit, totalPages: Math.ceil(total / query.limit) },
    range: { from: occurred_at.gte?.toISOString() ?? null, to: (occurred_at.lt ?? occurred_at.lte)?.toISOString() ?? null, to_exclusive: Boolean(occurred_at.lt) },
  });
}

function handleEventQueryError(err: any, res: Response) {
  if (err instanceof EventQueryError) return res.status(400).json({ error: err.message });
  if (err?.name === 'ZodError') return res.status(400).json({ error: err.issues.map((i: any) => `${i.path.join('.') || 'query'}: ${i.message}`).join(', ') });
  return res.status(500).json({ error: 'An unexpected error occurred' });
}

/** GET /api/resources/units/:unit_id/events — change history of one unit (kept after the unit is removed). */
export async function getUnitEvents(req: Request, res: Response) {
  try {
    const unit_id = req.params.unit_id as string;
    const org = getOrgFilter(req);
    const unit = await prisma.resourceUnit.findUnique({ where: { unit_id }, include: { pool: { select: { organization_id: true } } } });
    let organization_id = unit?.pool.organization_id;
    if (organization_id === undefined) {
      // A removed unit still has its history.
      const last = await prisma.resourceEvent.findFirst({ where: { unit_id, ...(org.organization_id !== undefined ? { organization_id: org.organization_id } : {}) }, select: { organization_id: true } });
      organization_id = last?.organization_id;
    }
    if (organization_id === undefined || (org.organization_id !== undefined && org.organization_id !== organization_id)) {
      return res.status(404).json({ error: 'Unit not found' });
    }
    await listResourceEvents(req, res, { organization_id, unit_id });
  } catch (err: any) {
    handleEventQueryError(err, res);
  }
}

/** GET /api/resources/pools/:pool_id/events — pool-level and unit events of one pool. */
export async function getPoolEvents(req: Request, res: Response) {
  try {
    const pool_id = req.params.pool_id as string;
    const org = getOrgFilter(req);
    const pool = await prisma.renewableResourcePool.findUnique({ where: { pool_id }, select: { organization_id: true } });
    if (!pool || (org.organization_id !== undefined && org.organization_id !== pool.organization_id)) {
      return res.status(404).json({ error: 'Pool not found' });
    }
    await listResourceEvents(req, res, { organization_id: pool.organization_id, pool_id });
  } catch (err: any) {
    handleEventQueryError(err, res);
  }
}
