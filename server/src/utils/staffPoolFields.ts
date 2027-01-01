import { z } from 'zod';

// Extra per-staff fields defined by staff (human resource) pools.
// A pool holds the definitions (ResourcePool.staff_fields: [{key, label?, type, default?}]); each staff member
// holds the values (Staff.pool_fields: {key: value}) for every field of the pools they are assigned to.
//
// Types: string, float (any number, e.g. 7.5) or number (a whole number, e.g. 3).
// A key is added once: when several of a staff member's pools define the same key, the first of those
// pools (earliest in pool_assignments) owns it and its type applies. Assigning another pool with the same
// key adds nothing and keeps the value the staff member already has.

export const STAFF_FIELD_TYPES = ['string', 'float', 'number'] as const;
export type StaffFieldType = (typeof STAFF_FIELD_TYPES)[number];

export type StaffFieldDefinition = { key: string; label?: string; type: StaffFieldType; default?: string | number | null };
export type StaffFieldValues = Record<string, string | number | null>;
/** A definition plus the pool that owns it for a staff member. */
export type OwnedStaffField = StaffFieldDefinition & { pool_id: string };

const KEY_RE = /^[a-z][a-z0-9_]{0,63}$/;

/**
 * Keys with a meaning elsewhere: bed allocation reads them from pool_fields. A pool that defines one must
 * use type `number`, and values (and defaults) must be in range.
 */
export const ALLOCATION_STAFF_FIELDS = {
  competency_score: { min: 0, max: 10, label: 'Competency (0-10)' },
  min_assignment: { min: 0, label: 'Min beds per block' },
  max_assignment: { min: 0, label: 'Max beds per block' },
} as const satisfies Record<string, { min: number; max?: number; label: string }>;
type AllocationKey = keyof typeof ALLOCATION_STAFF_FIELDS;
const isAllocationKey = (key: string): key is AllocationKey => Object.prototype.hasOwnProperty.call(ALLOCATION_STAFF_FIELDS, key);

/** The three allocation fields as staff_fields definitions (type number), with optional defaults. */
export function allocationStaffFieldDefinitions(defaults: Partial<Record<AllocationKey, number | null>> = {}): StaffFieldDefinition[] {
  return (Object.keys(ALLOCATION_STAFF_FIELDS) as AllocationKey[]).map(key => ({
    key, label: ALLOCATION_STAFF_FIELDS[key].label, type: 'number' as const, default: defaults[key] ?? null,
  }));
}

/** Range errors of the allocation keys, incl. min_assignment <= max_assignment, for a full set of values. */
export function allocationFieldErrors(values: Record<string, unknown>): string[] {
  const errors: string[] = [];
  for (const key of Object.keys(ALLOCATION_STAFF_FIELDS) as AllocationKey[]) {
    const v = values[key];
    if (v === null || v === undefined || typeof v !== 'number') continue;
    const rule: { min: number; max?: number } = ALLOCATION_STAFF_FIELDS[key];
    if (v < rule.min || (rule.max !== undefined && v > rule.max)) {
      errors.push(`pool_fields.${key} must be ${rule.max !== undefined ? `between ${rule.min} and ${rule.max}` : `${rule.min} or more`}`);
    }
  }
  const min = values.min_assignment, max = values.max_assignment;
  if (typeof min === 'number' && typeof max === 'number' && min > max) errors.push('pool_fields.min_assignment cannot exceed max_assignment');
  return errors;
}

/** Error text when `value` doesn't fit `definition`, else null. `null` always fits (an empty value). */
export function staffFieldValueError(definition: StaffFieldDefinition, value: unknown): string | null {
  if (value === null) return null;
  const name = `pool_fields.${definition.key}`;
  if (isAllocationKey(definition.key) && typeof value === 'number' && Number.isInteger(value)) {
    const error = allocationFieldErrors({ [definition.key]: value })[0];
    if (error) return error;
  }
  switch (definition.type) {
    case 'string':
      return typeof value === 'string' ? null : `${name} must be a string`;
    case 'float':
      return typeof value === 'number' && Number.isFinite(value) ? null : `${name} must be a number (float)`;
    case 'number':
      return typeof value === 'number' && Number.isInteger(value) ? null : `${name} must be a whole number`;
    default:
      return `${name} has an unknown type`;
  }
}

const staffFieldDefinitionSchema = z
  .object({
    key: z.string().regex(KEY_RE, 'staff_fields[].key must be snake_case (a-z, 0-9, _), starting with a letter, max 64 chars'),
    label: z.string().min(1).max(100).optional(),
    type: z.enum(STAFF_FIELD_TYPES, { errorMap: () => ({ message: 'staff_fields[].type must be string, float or number' }) }),
    default: z.union([z.string(), z.number(), z.null()]).optional(),
  })
  .strict()
  .superRefine((definition, ctx) => {
    if (isAllocationKey(definition.key) && definition.type !== 'number') {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `staff_fields "${definition.key}" is used by bed allocation and must have type number` });
    }
    if (definition.default !== undefined) {
      const error = staffFieldValueError(definition, definition.default);
      if (error) ctx.addIssue({ code: z.ZodIssueCode.custom, message: `staff_fields "${definition.key}" default: ${error}` });
    }
  });

export const staffFieldsSchema = z
  .array(staffFieldDefinitionSchema)
  .max(50, 'staff_fields can have at most 50 fields')
  .superRefine((definitions, ctx) => {
    const seen = new Set<string>();
    for (const definition of definitions) {
      if (seen.has(definition.key)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: `staff_fields has "${definition.key}" more than once` });
      seen.add(definition.key);
    }
  });

/** Stored definitions (pool JSON) as a typed list; anything malformed is ignored. */
export function readStaffFields(stored: unknown): StaffFieldDefinition[] {
  const parsed = staffFieldsSchema.safeParse(stored ?? []);
  return parsed.success ? (parsed.data as StaffFieldDefinition[]) : [];
}

/** Pool ids of a stored pool_assignments list, in assignment order, without duplicates. */
export function assignedPoolIds(assignments: unknown): string[] {
  if (!Array.isArray(assignments)) return [];
  const ids: string[] = [];
  for (const a of assignments) {
    const id = typeof a === 'string' ? a : a && typeof a === 'object' ? (a as any).pool_id : undefined;
    if (typeof id === 'string' && id && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

/** For each key, the definition of the first assigned pool that defines it (no duplicate keys). */
export function ownedStaffFields(poolIds: string[], definitionsByPool: Map<string, StaffFieldDefinition[]>): OwnedStaffField[] {
  const byKey = new Map<string, OwnedStaffField>();
  for (const poolId of poolIds) {
    for (const definition of definitionsByPool.get(poolId) ?? []) {
      if (!byKey.has(definition.key)) byKey.set(definition.key, { ...definition, pool_id: poolId });
    }
  }
  return [...byKey.values()];
}

function plainObject(value: unknown): StaffFieldValues {
  return value && typeof value === 'object' && !Array.isArray(value) ? { ...(value as StaffFieldValues) } : {};
}

/**
 * A staff member's pool_fields after a change to their pools (or to a pool's definitions).
 *  - every field of the assigned pools is present once;
 *  - a key the staff member doesn't have yet is added with its owning pool's default (or null);
 *  - a key they already have keeps its value, also when a newly assigned pool defines the same key;
 *  - keys are removed only when a pool is unassigned (`removedPoolIds` not empty): then every key that none
 *    of the still-assigned pools defines goes. Without an unassignment nothing is removed, so a key a pool
 *    has since dropped from its staff_fields stays with the staff member until they leave a pool.
 * `conflicts` lists kept keys whose current value doesn't fit the owning pool's type.
 */
export function resolveStaffPoolFields(input: {
  poolIds: string[];
  definitionsByPool: Map<string, StaffFieldDefinition[]>;
  existing: unknown;
  removedPoolIds?: string[];
}): { values: StaffFieldValues; owned: OwnedStaffField[]; conflicts: string[] } {
  const current = plainObject(input.existing);
  const owned = ownedStaffFields(input.poolIds, input.definitionsByPool);
  const ownedKeys = new Set(owned.map(o => o.key));
  const unassigning = (input.removedPoolIds ?? []).length > 0;
  // Keys no assigned pool defines stay, unless a pool is being unassigned.
  const values: StaffFieldValues = {};
  if (!unassigning) {
    for (const [key, value] of Object.entries(current)) if (!ownedKeys.has(key)) values[key] = value;
  }
  const conflicts: string[] = [];
  for (const field of owned) {
    if (!Object.prototype.hasOwnProperty.call(current, field.key)) {
      values[field.key] = field.default ?? null;
      continue;
    }
    const value = current[field.key] ?? null;
    if (staffFieldValueError(field, value)) conflicts.push(field.key);
    values[field.key] = value;
  }
  return { values, owned, conflicts };
}

/** Checks `input` (a partial set of values) against the owned fields and merges it over `values`. */
export function applyStaffFieldInput(
  owned: OwnedStaffField[],
  values: StaffFieldValues,
  input: unknown,
): { values: StaffFieldValues; errors: string[] } {
  if (input === undefined) return { values, errors: [] };
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return { values, errors: ['pool_fields must be an object of { key: value }'] };
  }
  const byKey = new Map(owned.map(field => [field.key, field]));
  const next = { ...values };
  const inputKeys = Object.keys(input as Record<string, unknown>);
  const errors: string[] = [];
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    const field = byKey.get(key);
    if (!field) {
      errors.push(owned.length
        ? `pool_fields.${key} is not defined by this staff member's pools (defined: ${owned.map(f => f.key).join(', ')})`
        : `pool_fields.${key} is not defined: this staff member's pools have no staff_fields`);
      continue;
    }
    const error = staffFieldValueError(field, value);
    if (error) errors.push(error);
    else next[key] = value as string | number | null;
  }
  // min <= max across the two keys, once either of them is being changed.
  if (!errors.length && (inputKeys.includes('min_assignment') || inputKeys.includes('max_assignment'))) {
    errors.push(...allocationFieldErrors(next).filter(e => e.includes('cannot exceed')));
  }
  return { values: next, errors };
}
