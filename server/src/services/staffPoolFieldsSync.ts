import { Prisma, PrismaClient } from '@prisma/client';
import {
  applyStaffFieldInput,
  assignedPoolIds,
  readStaffFields,
  resolveStaffPoolFields,
  staffFieldValueError,
  StaffFieldDefinition,
  StaffFieldValues,
} from '../utils/staffPoolFields';

type Db = PrismaClient | Prisma.TransactionClient;

/** staff_fields of the given pools of an organization, by pool_id. Unknown pool ids have none. */
export async function loadPoolStaffFields(db: Db, organizationId: number, poolIds: string[]): Promise<Map<string, StaffFieldDefinition[]>> {
  if (!poolIds.length) return new Map();
  const pools = await db.resourcePool.findMany({
    where: { organization_id: organizationId, pool_id: { in: poolIds } },
    select: { pool_id: true, staff_fields: true },
  });
  return new Map(pools.map(p => [p.pool_id, readStaffFields(p.staff_fields)]));
}

export class StaffPoolFieldsError extends Error {
  constructor(public status: 400 | 409, message: string) {
    super(message);
  }
}

/**
 * pool_fields for a staff member with these pool assignments: keys of their pools (once each), existing
 * values kept, new keys at their default; when a pool is unassigned (`previousAssignments` minus the new
 * ones), keys no remaining pool defines are removed; then `input` (the request's pool_fields) on top.
 * Throws 400 for an unknown key / wrong type in `input`, 409 when a kept value doesn't fit its type
 * and the request doesn't replace it.
 */
export async function buildStaffPoolFields(
  db: Db,
  organizationId: number,
  poolAssignments: unknown,
  existing: unknown,
  input?: unknown,
  previousAssignments?: unknown,
): Promise<StaffFieldValues> {
  const poolIds = assignedPoolIds(poolAssignments);
  const removedPoolIds = assignedPoolIds(previousAssignments).filter(id => !poolIds.includes(id));
  const definitionsByPool = await loadPoolStaffFields(db, organizationId, poolIds);
  const resolved = resolveStaffPoolFields({ poolIds, definitionsByPool, existing, removedPoolIds });
  const applied = applyStaffFieldInput(resolved.owned, resolved.values, input);
  if (applied.errors.length) throw new StaffPoolFieldsError(400, applied.errors.join(', '));
  const stillWrong = resolved.owned.filter(f => staffFieldValueError(f, applied.values[f.key] ?? null));
  if (stillWrong.length) {
    throw new StaffPoolFieldsError(
      409,
      stillWrong.map(f => `pool_fields.${f.key} = ${JSON.stringify(applied.values[f.key])} doesn't fit type ${f.type} (from pool ${f.pool_id}); send a new value`).join(', '),
    );
  }
  return applied.values;
}

/**
 * After a pool's staff_fields change: re-maps pool_fields of every staff member assigned to it
 * (new keys added at their default; a key the pool no longer defines stays with the staff member, since
 * fields are only removed when a pool is unassigned).
 * Throws 409 (and changes nothing, when run in a transaction) if a kept value no longer fits its type.
 */
export async function syncPoolMembersStaffFields(db: Db, organizationId: number, poolId: string): Promise<number> {
  const members = await db.staff.findMany({
    where: { organization_id: organizationId, pool_assignments: { array_contains: [{ pool_id: poolId }] } as any },
    select: { id: true, staff_id: true, pool_assignments: true, pool_fields: true },
  });
  const allPoolIds = [...new Set(members.flatMap(m => assignedPoolIds(m.pool_assignments)))];
  const definitionsByPool = await loadPoolStaffFields(db, organizationId, allPoolIds);
  const updates: Array<{ id: number; values: StaffFieldValues }> = [];
  const conflicts: string[] = [];
  for (const m of members) {
    const { values, conflicts: bad } = resolveStaffPoolFields({
      poolIds: assignedPoolIds(m.pool_assignments),
      definitionsByPool,
      existing: m.pool_fields,
    });
    for (const key of bad) conflicts.push(`${m.staff_id}.${key} = ${JSON.stringify(values[key])}`);
    if (JSON.stringify(values) !== JSON.stringify(m.pool_fields)) updates.push({ id: m.id, values });
  }
  if (conflicts.length) {
    throw new StaffPoolFieldsError(409, `Existing staff values don't fit the new types: ${conflicts.slice(0, 20).join(', ')}${conflicts.length > 20 ? ` (+${conflicts.length - 20} more)` : ''}`);
  }
  for (const u of updates) await db.staff.update({ where: { id: u.id }, data: { pool_fields: u.values } });
  return updates.length;
}
