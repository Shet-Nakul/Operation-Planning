import { z } from 'zod';

// Custom fields for the units of a renewable resource pool.
// The pool holds the definitions (RenewableResourcePool.unit_fields), each unit holds the values (ResourceUnit.fields),
// e.g. a bed pool defines `bed_id: string`, `acuity_score: number`, `patient_id: string` and every bed carries its own values.

export const UNIT_FIELD_TYPES = ['string', 'number', 'integer', 'boolean', 'date', 'datetime', 'enum'] as const;
export type UnitFieldType = (typeof UNIT_FIELD_TYPES)[number];

const KEY_RE = /^[a-z][a-z0-9_]{0,63}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export type UnitFieldDefinition = {
  key: string;
  label?: string;
  type: UnitFieldType;
  options?: string[];
  default?: unknown;
  description?: string;
};

export type UnitFieldValues = Record<string, unknown>;

function isValidDate(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Error text when `value` doesn't fit `definition`, else null. `null` always fits (an empty value). */
export function unitFieldValueError(definition: UnitFieldDefinition, value: unknown): string | null {
  if (value === null) return null;
  const name = `fields.${definition.key}`;
  switch (definition.type) {
    case 'string':
      return typeof value === 'string' ? null : `${name} must be a string`;
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) ? null : `${name} must be a number`;
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value) ? null : `${name} must be an integer`;
    case 'boolean':
      return typeof value === 'boolean' ? null : `${name} must be true or false`;
    case 'date':
      return typeof value === 'string' && isValidDate(value) ? null : `${name} must be a date (YYYY-MM-DD)`;
    case 'datetime':
      return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value) && !Number.isNaN(Date.parse(value))
        ? null
        : `${name} must be a date-time (YYYY-MM-DDTHH:mm[:ss][Z|±HH:mm])`;
    case 'enum':
      return typeof value === 'string' && (definition.options ?? []).includes(value)
        ? null
        : `${name} must be one of: ${(definition.options ?? []).join(', ')}`;
    default:
      return `${name} has an unknown type`;
  }
}

const unitFieldDefinitionSchema = z
  .object({
    key: z.string().regex(KEY_RE, 'unit_fields[].key must be snake_case (a-z, 0-9, _), starting with a letter, max 64 chars'),
    label: z.string().min(1).max(100).optional(),
    type: z.enum(UNIT_FIELD_TYPES),
    options: z.array(z.string().min(1)).min(1).optional(),
    default: z.any().optional(),
    description: z.string().max(500).optional(),
  })
  .strict()
  .superRefine((definition, ctx) => {
    if (definition.type === 'enum' && !definition.options?.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `unit_fields "${definition.key}": an enum field needs options` });
    }
    if (definition.type !== 'enum' && definition.options !== undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `unit_fields "${definition.key}": options are only for enum fields` });
    }
    if (definition.default !== undefined) {
      const error = unitFieldValueError(definition as UnitFieldDefinition, definition.default);
      if (error) ctx.addIssue({ code: z.ZodIssueCode.custom, message: `unit_fields "${definition.key}" default: ${error}` });
    }
  });

export const unitFieldsSchema = z
  .array(unitFieldDefinitionSchema)
  .max(50, 'unit_fields can have at most 50 fields')
  .superRefine((definitions, ctx) => {
    const seen = new Set<string>();
    for (const definition of definitions) {
      if (seen.has(definition.key)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `unit_fields has "${definition.key}" more than once` });
      }
      seen.add(definition.key);
    }
  });

/** Stored definitions (pool JSON) as a typed list; anything malformed is ignored. */
export function readUnitFields(stored: unknown): UnitFieldDefinition[] {
  const parsed = unitFieldsSchema.safeParse(stored ?? []);
  return parsed.success ? (parsed.data as UnitFieldDefinition[]) : [];
}

function plainObject(value: unknown): UnitFieldValues {
  return value && typeof value === 'object' && !Array.isArray(value) ? { ...(value as UnitFieldValues) } : {};
}

/** A new unit's values: every defined field, with its default (or null). */
export function defaultUnitFieldValues(definitions: UnitFieldDefinition[]): UnitFieldValues {
  const values: UnitFieldValues = {};
  for (const definition of definitions) values[definition.key] = definition.default ?? null;
  return values;
}

/**
 * Checks `input` (a partial set of values) against the definitions and merges it over `existing`.
 * Unknown keys and values of the wrong type are errors; `null` clears a value.
 */
export function mergeUnitFieldValues(
  definitions: UnitFieldDefinition[],
  existing: unknown,
  input: unknown,
): { values: UnitFieldValues; errors: string[] } {
  const errors: string[] = [];
  if (input !== undefined && (input === null || typeof input !== 'object' || Array.isArray(input))) {
    return { values: plainObject(existing), errors: ['fields must be an object of { key: value }'] };
  }
  const byKey = new Map(definitions.map(definition => [definition.key, definition]));
  const values = { ...defaultUnitFieldValues(definitions), ...plainObject(existing) };
  for (const [key, value] of Object.entries(plainObject(input))) {
    const definition = byKey.get(key);
    if (!definition) {
      errors.push(
        definitions.length
          ? `fields.${key} is not defined for this pool (defined: ${definitions.map(d => d.key).join(', ')})`
          : `fields.${key} is not defined for this pool (the pool has no unit_fields)`,
      );
      continue;
    }
    const error = unitFieldValueError(definition, value);
    if (error) errors.push(error);
    else values[key] = value;
  }
  // Values of fields the pool no longer defines are not kept.
  for (const key of Object.keys(values)) if (!byKey.has(key)) delete values[key];
  return { values, errors };
}

/**
 * Re-maps a unit's stored values to new definitions: removed fields are dropped, new fields get their default,
 * kept fields keep their value. Returns the keys whose current value doesn't fit the new definition.
 */
export function remapUnitFieldValues(
  definitions: UnitFieldDefinition[],
  existing: unknown,
): { values: UnitFieldValues; conflicts: string[] } {
  const current = plainObject(existing);
  const values: UnitFieldValues = {};
  const conflicts: string[] = [];
  for (const definition of definitions) {
    if (Object.prototype.hasOwnProperty.call(current, definition.key)) {
      const value = current[definition.key] ?? null;
      if (unitFieldValueError(definition, value)) conflicts.push(definition.key);
      values[definition.key] = value;
    } else {
      values[definition.key] = definition.default ?? null;
    }
  }
  return { values, conflicts };
}
