import type { OpenAPIV3 } from 'openapi-types';
import { resourceExamples as X } from './renewableResourcesExamples';

/** Short intro for the unit endpoints; the full walk-through is in the Renewable Resource Pools section. */
export const resourceUnitsTag: OpenAPIV3.TagObject = {
  name: 'Resource Units',
  description: [
    'One **unit** = one bed, room or device inside a renewable resource pool. Use these endpoints for day-to-day changes to a single unit:',
    '',
    '| I want to… | Call |',
    '|---|---|',
    '| Admit a patient / mark a bed in use | `PATCH /api/resources/units/{unit_id}` with `status: "IN_USE"` and `fields` |',
    '| Discharge / free a bed | `PATCH` with `status: "AVAILABLE"`, clear fields with `null` |',
    '| Take a unit out for maintenance until a time | `PATCH` with `status: "MAINTENANCE"` and `status_till` |',
    '| Block a unit every week or for some days | `PATCH` with `block_bookings` (replaces the list) |',
    '| Hold a unit for a time window | `POST /api/resources/units/{unit_id}/reservations` |',
    '| Cancel a hold | `PUT …/reservations/{reservation_id}` with `status: "CANCELLED"` (or `DELETE`) |',
    '| See what happened to the unit | `GET /api/resources/units/{unit_id}/events?from=…&to=…` (in Renewable Resource Pools) |',
    '',
    '`unit_id` is unique across all pools. The custom `fields` a unit accepts are the ones its pool defines in `unit_fields`; see the **Renewable Resource Pools** section for the full guide and examples.',
  ].join('\n'),
};

/** Guide shown at the top of the "Renewable Resource Pools" section in Swagger UI. */
export const renewableResourcesTag: OpenAPIV3.TagObject = {
  name: 'Renewable Resource Pools',
  description: [
    '**Physical, reusable resources**: beds, rooms, ventilators, monitors, vehicles. A *pool* groups units of one type (e.g. "ICU Bed Pool"); each *unit* is one bed or device, tracked on its own.',
    'Not the same as `/api/pools`, which are *staff* pools for rostering. Every response here has `pool_type: "renewable_resource_pool"`.',
    '',
    '### Quick start: an ICU bed pool from start to finish',
    '| Step | Call | What happens |',
    '|---|---|---|',
    '| 1 | `POST /api/resources/pools` | Creates the pool **and** `total_capacity` units (`<unit_prefix>-01`, `-02`, …). Define your own unit fields here (`unit_fields`). |',
    '| 2 | `GET /api/resources/pools/{pool_id}` | The pool with every unit, its live `current_status` and its `fields`. |',
    '| 3 | `PATCH /api/resources/units/{unit_id}` | Admit a patient: `status: "IN_USE"` plus `fields` (patient id, acuity…). Discharge: back to `AVAILABLE`, clear fields with `null`. |',
    '| 4 | `POST /api/resources/units/{unit_id}/reservations` | Book a unit for a time window (e.g. post-op recovery). |',
    '| 5 | `PUT /api/resources/pools/{pool_id}/capacity` | Add or remove units (only AVAILABLE units are removed). |',
    '| 6 | `PUT /api/resources/pools/{pool_id}` | Change name, ward, location, status or the list of unit fields. |',
    '| 7 | `GET /api/resources/units/{unit_id}/events` | Everything that ever happened to that unit, filterable by date. |',
    '',
    'Each endpoint below has ready-made examples from this walk-through (pick them in the **Examples** dropdown).',
    '',
    '### Key ideas',
    '- **`status` vs `current_status`.** `status` is what you set. `current_status` is worked out when you read: an ACTIVE reservation covering now → `RESERVED`; a block booking covering now → `BLOCKED`; `status_till` passed → `AVAILABLE`; otherwise `status`.',
    '- **Custom unit fields.** The pool\'s `unit_fields` lists them (`key`, `type`, optional `label`, `default`, `options`, `description`); each unit stores its values in `fields`. Types: `string`, `number` (decimals), `integer`, `boolean`, `date` (`YYYY-MM-DD`), `datetime`, `enum` (needs `options`). New units start with the defaults (else `null`). A `PATCH` changes only the keys you send; `null` clears one; wrong types and unknown keys are refused (400) with the field named.',
    '- **Changing the field list** (`PUT /api/resources/pools/{pool_id}` with `unit_fields`) updates every unit at once: removed fields are dropped, new ones get their default, kept ones keep their value. If a kept value no longer fits (3.5 when the type becomes `integer`) you get 409 naming the unit, and nothing changes.',
    '- **Block bookings** (`block_bookings` on a unit) are planned unavailability: `{"type":"weekly","day":"sunday","start":"06:00","end":"08:00"}` or `{"type":"date_range","from":"…","to":"…"}`. Sending `block_bookings` replaces the whole list.',
    '- **Two kinds of reservation.** Unit reservations (`/api/resources/units/{unit_id}/reservations`) are proper records with ACTIVE/CANCELLED status and drive `RESERVED`. Pool reservations (`/api/resources/pools/{pool_id}/reservations`) are a simple list on the pool.',
    '- **Ward.** `ward_id` links a pool to the Ward catalog, like staff pools; `ward` shows its name and follows renames. Filter with `?ward_id=`.',
    '- **Change history.** Every create or update writes an event (who, when, what changed `from` → `to`). Read it per unit or per pool, by date range. A removed unit keeps its history.',
    '',
    '### Times',
    'Times without an offset (`2027-01-05T08:30`) are hospital time (`APP_TIMEZONE`, e.g. Asia/Kolkata); with `Z` or `+05:30` they are used as given. Stored timestamps come back in UTC (`…Z`), so `08:30` India time is returned as `03:00Z`.',
    '',
    '### Errors you will see',
    '| Code | When |',
    '|---|---|',
    '| 400 | Invalid body or query: wrong field type, unknown field, bad date, bad `unit_fields` definition, ward of another organization |',
    '| 404 | Pool or unit doesn\'t exist (or belongs to another organization, for the events and pool-update endpoints) |',
    '| 409 | Unit id already taken (unit ids are unique across **all** pools, so pick a distinct `unit_prefix`); capacity cut with too few AVAILABLE units; field-list change that doesn\'t fit stored values |',
    '',
    '### Good to know',
    '- `GET /api/resources/pools` (list) counts `in_use`/`available` from the stored `status`; the pool detail counts from `current_status`, so a reserved or blocked unit can show differently.',
    '- In the pool detail, `health.avg_turnover_minutes`, `projected_load_24h` and `queue_length` are fixed placeholder numbers; only `maintenance_status` is real. The capacity response\'s `affected_workflows` is also a placeholder.',
    '- Any change here re-runs surgery planning automatically within about 10 seconds. Staff rostering is not affected.',
  ].join('\n'),
};

/** Shared pool_type field included in every renewable resource pool response */
const renewablePoolTypeField = {
  pool_type: {
    type: 'string',
    enum: ['renewable_resource_pool'],
    readOnly: true,
    description: 'Discriminator identifying this as a **renewable resource pool** — a pool of reusable physical assets (beds, equipment, rooms, devices). Distinct from `human_resource_pool` (`/api/pools`) which tracks staff teams.',
    example: 'renewable_resource_pool',
  },
};

const unitReservationSchema = {
  type: 'object',
  properties: {
    id: { type: 'integer', readOnly: true },
    reservation_id: { type: 'string', readOnly: true, example: '550e8400-e29b-41d4-a716-446655440000' },
    unit_id: { type: 'integer', readOnly: true },
    from_datetime: { type: 'string', example: '2026-08-05T09:00', description: 'ISO datetime. Without an offset it is wall-clock time in APP_TIMEZONE; with Z or +hh:mm it is used as given' },
    to_datetime: { type: 'string', example: '2026-08-05T11:30', description: 'ISO datetime. Without an offset it is wall-clock time in APP_TIMEZONE; with Z or +hh:mm it is used as given' },
    reason: { type: 'string', example: 'Patient admission' },
    reference_id: { type: 'string', example: 'SURG-Rob-0014', description: 'Optional link to a surgery or external entity' },
    status: { type: 'string', enum: ['ACTIVE', 'CANCELLED'], default: 'ACTIVE' },
    created_at: { type: 'string', format: 'date-time', readOnly: true },
    updated_at: { type: 'string', format: 'date-time', readOnly: true },
  },
  required: ['from_datetime', 'to_datetime'],
};

const blockBookingSchema = {
  oneOf: [
    {
      type: 'object',
      title: 'Date Range Block',
      description: 'Block the unit for a specific date-time range.',
      properties: {
        type: { type: 'string', enum: ['date_range'] },
        from: { type: 'string', example: '2026-08-05T00:00', description: 'ISO datetime. Without an offset it is wall-clock time in APP_TIMEZONE; with Z or +hh:mm it is used as given' },
        to: { type: 'string', example: '2026-08-07T23:59', description: 'ISO datetime. Without an offset it is wall-clock time in APP_TIMEZONE; with Z or +hh:mm it is used as given' },
        reason: { type: 'string', example: 'Deep cleaning' },
      },
      required: ['type', 'from', 'to'],
    },
    {
      type: 'object',
      title: 'Weekly Recurring Block',
      description: 'Block the unit for a recurring weekly time window (e.g. every Monday 08:00–10:00).',
      properties: {
        type: { type: 'string', enum: ['weekly'] },
        day: { type: 'string', enum: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'], example: 'monday' },
        start: { type: 'string', pattern: '^\\d{2}:\\d{2}$', example: '08:00' },
        end: { type: 'string', pattern: '^\\d{2}:\\d{2}$', example: '10:00' },
        reason: { type: 'string', example: 'Scheduled maintenance' },
      },
      required: ['type', 'day', 'start', 'end'],
    },
  ],
};

const unitFieldDefinitionDoc = {
  type: 'object',
  required: ['key', 'type'],
  additionalProperties: false,
  properties: {
    key: { type: 'string', pattern: '^[a-z][a-z0-9_]{0,63}$', example: 'acuity_score', description: 'snake_case, unique in the pool' },
    label: { type: 'string', example: 'Acuity score' },
    type: { type: 'string', enum: ['string', 'number', 'integer', 'boolean', 'date', 'datetime', 'enum'], description: 'date = YYYY-MM-DD, datetime = YYYY-MM-DDTHH:mm[:ss][Z|±HH:mm], enum needs options' },
    options: { type: 'array', items: { type: 'string' }, description: 'Only for enum' },
    default: { description: 'Value new units get (must fit the type); otherwise null' },
    description: { type: 'string' },
  },
};

const unitFieldsDoc = {
  type: 'array',
  maxItems: 50,
  items: unitFieldDefinitionDoc,
  description: 'Custom fields every unit of this pool carries (values in each unit\'s `fields`).',
  example: [
    { key: 'bed_id', label: 'Bed ID', type: 'string' },
    { key: 'acuity_score', label: 'Acuity score', type: 'number', default: 0 },
    { key: 'patient_id', label: 'Patient ID', type: 'string' },
    { key: 'isolation', type: 'enum', options: ['NONE', 'CONTACT', 'AIRBORNE'], default: 'NONE' },
  ],
};

const resourceUnitSchema = {
  type: 'object',
  properties: {
    unit_id: { type: 'string', example: 'ICU-01', readOnly: true },
    status: {
      type: 'string',
      enum: ['AVAILABLE', 'IN_USE', 'MAINTENANCE', 'RESERVED', 'BLOCKED'],
      description: 'Stored base status.',
    },
    current_status: {
      type: 'string',
      enum: ['AVAILABLE', 'IN_USE', 'MAINTENANCE', 'RESERVED', 'BLOCKED'],
      readOnly: true,
      description: [
        'Live status computed at read time:',
        '1. RESERVED — if any ACTIVE reservation covers now.',
        '2. BLOCKED — if a `block_bookings` entry matches now (date_range or weekly).',
        '3. AVAILABLE — if `status_till` is set and has passed.',
        '4. Stored `status` otherwise.',
      ].join('\n'),
    },
    status_till: {
      type: 'string',
      format: 'date-time',
      nullable: true,
      description: 'When the current status is expected to expire. After this datetime, `current_status` auto-reverts to AVAILABLE.',
      example: '2026-08-06T18:00:00.000Z',
    },
    block_bookings: {
      type: 'array',
      items: blockBookingSchema,
      description: 'Scheduled unavailability windows. Supports both date-range (one-off) and weekly (recurring) shapes.',
    },
    variant: { type: 'string', example: 'STANDARD' },
    attributes: { type: 'object', description: 'Free-form unit metadata (e.g. room number, model)' },
    fields: {
      type: 'object',
      additionalProperties: true,
      description: "Values of the pool's `unit_fields`: one key per defined field (null = not set). Type-checked against the definitions.",
      example: { bed_id: 'B-12', acuity_score: 3.5, patient_id: 'PAT-001', isolation: 'NONE' },
    },
    assigned_to: { type: 'string', nullable: true, example: 'STAFF-0105', description: 'Who has this unit now. For beds in an allocation group it is set by the server: the staff id from the saved bed allocation for the block running now, only while that staff member is marked PRESENT in attendance.' },
    assigned_at: { type: 'string', format: 'date-time', nullable: true, description: 'Start of the current assignment (for beds: the allocation block start).' },
    estimated_release: { type: 'string', format: 'date-time', nullable: true, description: 'Expected end (for beds: the allocation block end).' },
    last_released_at: { type: 'string', format: 'date-time', nullable: true, description: 'When the last assignment was cleared.' },
    created_at: { type: 'string', format: 'date-time', readOnly: true },
    updated_at: { type: 'string', format: 'date-time', readOnly: true },
  },
};

const poolPathParam = { name: 'pool_id', in: 'path', required: true, schema: { type: 'string' }, example: 'ICU-BED-101' };
const unitPathParam = { name: 'unit_id', in: 'path', required: true, schema: { type: 'string' }, example: 'ICU-01' };
const reservationPathParam = { name: 'reservation_id', in: 'path', required: true, schema: { type: 'string' }, example: '550e8400-e29b-41d4-a716-446655440000' };

const RESOURCE_EVENT_TYPE_LIST = [
  'POOL_CREATED', 'POOL_UPDATED', 'POOL_CAPACITY_CHANGED', 'POOL_HOURS_UPDATED', 'POOL_RESERVATION_CREATED', 'POOL_RESERVATION_DELETED',
  'UNIT_CREATED', 'UNIT_UPDATED', 'UNIT_REMOVED', 'UNIT_FIELDS_REMAPPED', 'UNIT_RESERVATION_CREATED', 'UNIT_RESERVATION_UPDATED', 'UNIT_RESERVATION_DELETED',
];

const eventsDescription = (scope: string) => [
  `Every add or update of a renewable pool or unit writes one row to \`resource_events\` in the same transaction as the change, so this ${scope}'s history is complete.`,
  '',
  '**Event types:** `POOL_CREATED`, `POOL_UPDATED` (incl. `unit_fields`, ward, location, status), `POOL_CAPACITY_CHANGED`, `POOL_HOURS_UPDATED`, `POOL_RESERVATION_CREATED`/`_DELETED`,',
  '`UNIT_CREATED` (`details.source`: `pool_created` / `units_added` / `capacity_increase`), `UNIT_UPDATED`, `UNIT_REMOVED` (capacity decrease), `UNIT_FIELDS_REMAPPED` (pool field list changed a value),',
  '`UNIT_RESERVATION_CREATED`/`_UPDATED`/`_DELETED`. An update that changes nothing writes no event.',
  '',
  '**`changes`:** `{field: {from, to}}`; custom unit fields appear as `fields.<key>`. **`details`:** a snapshot for create/remove, the reservation for reservation events.',
  '',
  '**Date range:** `from`/`to` take a day (`YYYY-MM-DD`, a whole day in `APP_TIMEZONE`, `to` inclusive) or a date-time (no offset = `APP_TIMEZONE` time). Newest first, paged.',
].join('\n');

const eventQueryParams = [
  { name: 'from', in: 'query', schema: { type: 'string' }, example: '2027-01-01', description: 'Start (inclusive): YYYY-MM-DD or date-time' },
  { name: 'to', in: 'query', schema: { type: 'string' }, example: '2027-01-31', description: 'End: YYYY-MM-DD (whole day, inclusive) or date-time (inclusive)' },
  { name: 'event_type', in: 'query', schema: { type: 'string' }, example: 'UNIT_UPDATED,UNIT_RESERVATION_CREATED', description: `One or comma-separated: ${RESOURCE_EVENT_TYPE_LIST.join(', ')}` },
  { name: 'page', in: 'query', schema: { type: 'integer', default: 1, minimum: 1 } },
  { name: 'limit', in: 'query', schema: { type: 'integer', default: 50, minimum: 1, maximum: 500 } },
];

const resourceEventDoc = {
  type: 'object',
  properties: {
    id: { type: 'string', format: 'uuid' },
    organization_id: { type: 'integer' },
    pool_id: { type: 'string', example: 'TB-BED-931' },
    unit_id: { type: 'string', nullable: true, example: 'TB-01', description: 'null = pool-level event' },
    event_type: { type: 'string', enum: RESOURCE_EVENT_TYPE_LIST },
    changes: { type: 'object', additionalProperties: { type: 'object', properties: { from: {}, to: {} } } },
    details: { type: 'object' },
    reason: { type: 'string', nullable: true },
    actor_user_id: { type: 'integer', nullable: true, description: 'User who made the change' },
    occurred_at: { type: 'string', format: 'date-time' },
  },
};

const eventResponses = (notFound: string) => ({
  200: {
    description: 'Events, newest first',
    content: { 'application/json': { example: {
      success: true,
      data: [
        { id: '6f1c…', organization_id: 1, pool_id: 'TB-BED-931', unit_id: 'TB-01', event_type: 'UNIT_UPDATED',
          changes: { status: { from: 'AVAILABLE', to: 'IN_USE' }, 'fields.bed_id': { from: null, to: 'B-12' }, 'fields.acuity_score': { from: 0, to: 3.5 } },
          details: {}, reason: 'admitted', actor_user_id: 1, occurred_at: '2027-01-05T03:12:44.120Z' },
        { id: '2a9e…', organization_id: 1, pool_id: 'TB-BED-931', unit_id: 'TB-01', event_type: 'UNIT_CREATED', changes: {},
          details: { source: 'pool_created', status: 'AVAILABLE', variant: 'STANDARD', attributes: {}, fields: { bed_id: null, acuity_score: 0 } },
          reason: null, actor_user_id: 1, occurred_at: '2027-01-04T10:00:00.000Z' },
      ],
      pagination: { total: 2, page: 1, limit: 50, totalPages: 1 },
      range: { from: '2027-01-03T18:30:00.000Z', to: '2027-01-05T18:30:00.000Z', to_exclusive: true },
    }, schema: { type: 'object', properties: { success: { type: 'boolean' }, data: { type: 'array', items: resourceEventDoc } } } } },
  },
  400: { description: 'Bad query', content: { 'application/json': { examples: {
    badDate: { value: { error: 'from must be a date (YYYY-MM-DD) or date-time' } },
    order: { value: { error: 'from must be on or before to' } },
    badType: { value: { error: 'Unknown event_type: FOO (known: POOL_CREATED, …)' } },
  } } } },
  404: { description: notFound },
});

export const renewableResourcesDocs = {
  '/api/resources/pools': {
    get: {
      tags: ['Renewable Resource Pools'],
      summary: 'List renewable resource pools',
      description: [
        'Returns all **renewable resource pools** for the organisation.',
        '',
        'A renewable resource pool groups reusable physical assets of the same type — e.g. all ICU beds, all ventilators, all OR rooms.',
        'Each pool owns individual **ResourceUnit** rows tracked per-unit with status, block_bookings, and reservations.',
        '',
        'Every response item includes `pool_type: "renewable_resource_pool"` to unambiguously distinguish from',
        '`/api/pools` (human resource pools — clinical staff teams).',
        '',
        '**Note:** Not currently projected into scheduling or planning solver payloads.',
        'Mutating any pool or unit **triggers planning auto-run** within 10 s.',
      ].join('\n'),
      parameters: [
        { name: 'resource_type', in: 'query', schema: { type: 'string', enum: ['BED', 'EQUIPMENT', 'ROOM', 'DEVICE', 'VEHICLE'] }, description: 'Filter by physical asset type' },
        { name: 'department', in: 'query', schema: { type: 'string' }, description: 'Filter by department (string match — no FK)' },
        { name: 'ward_id', in: 'query', schema: { type: 'number' }, description: 'Filter by Ward catalog id' },
        { name: 'status', in: 'query', schema: { type: 'string', enum: ['OPERATIONAL', 'MAINTENANCE', 'DECOMMISSIONED'] }, description: 'Filter by pool status' },
        { name: 'orgId', in: 'query', schema: { type: 'number' } },
      ],
      responses: {
        200: {
          description: 'List of renewable resource pools',
          content: {
            'application/json': {
              schema: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    ...renewablePoolTypeField,
                    pool_id: { type: 'string', example: 'ICU-BED-101' },
                    pool_name: { type: 'string', example: 'ICU Bed Pool' },
                    resource_type: { type: 'string', enum: ['BED', 'EQUIPMENT', 'ROOM', 'DEVICE', 'VEHICLE'] },
                    department: { type: 'string', description: 'Department string (no FK — not grouped into per-dept planning payloads)' },
                    ward_id: { type: 'number', nullable: true },
                    ward: { type: 'string', nullable: true, description: 'Name of the linked Ward, kept in sync on rename' },
                    location: { type: 'string' },
                    total_capacity: { type: 'number' },
                    unit_count: { type: 'number' },
                    in_use: { type: 'number' },
                    available: { type: 'number' },
                    in_maintenance: { type: 'number' },
                    utilization_rate: { type: 'number', format: 'float' },
                    status: { type: 'string', enum: ['OPERATIONAL', 'MAINTENANCE', 'DECOMMISSIONED'] },
                    resources: { type: 'array', items: { type: 'string' }, description: 'unit_ids in this pool' },
                  },
                },
              },
            },
          },
        },
      },
    },
    post: {
      tags: ['Renewable Resource Pools'],
      summary: 'Create a renewable resource pool',
      description: [
        'Creates a new **renewable resource pool** of physical assets. Auto-generates `total_capacity` ResourceUnit rows on creation.',
        '',
        'Use `unit_prefix` to control unit ID generation (e.g. prefix `ICU` → units `ICU-01`, `ICU-02`, …).',
        '**Triggers planning auto-run** within 10 s.',
      ].join('\n'),
      requestBody: {
        content: {
          'application/json': {
            schema: {
              type: 'object',
              required: ['organization_id', 'pool_name', 'resource_type', 'total_capacity'],
              properties: {
                organization_id: { type: 'number' },
                pool_name: { type: 'string', example: 'ICU Bed Pool' },
                resource_type: { type: 'string', enum: ['BED', 'EQUIPMENT', 'ROOM', 'DEVICE', 'VEHICLE'] },
                department: { type: 'string', description: 'Department name string — no FK to departments table' },
                ward_id: { type: 'number', nullable: true, example: 3, description: 'Optional Ward catalog id (/api/catalogs/wards), same as /api/pools. Must belong to the organization (400 otherwise).' },
                location: { type: 'string' },
                total_capacity: { type: 'number', description: 'Number of individual units to auto-generate' },
                unit_prefix: { type: 'string', example: 'ICU', description: 'Prefix for auto-generated unit IDs' },
                default_variant: { type: 'string', default: 'STANDARD' },
                default_attributes: { type: 'object' },
                unit_fields: unitFieldsDoc,
                weekly_template: {
                  type: 'object',
                  description: 'Pool-level open hours per day. Each day: `{hours: [["HH:mm","HH:mm"]]}`. Empty hours = closed.',
                  example: {
                    monday:    { hours: [['08:00', '16:00']] },
                    tuesday:   { hours: [['08:00', '16:00']] },
                    wednesday: { hours: [['08:00', '16:00']] },
                    thursday:  { hours: [['08:00', '16:00']] },
                    friday:    { hours: [['08:00', '16:00']] },
                    saturday:  { hours: [] },
                    sunday:    { hours: [] },
                  },
                },
              },
            },
          },
        },
      },
      responses: {
        201: {
          description: 'Renewable resource pool created',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  ...renewablePoolTypeField,
                  pool_id: { type: 'string' },
                  pool_name: { type: 'string' },
                  total_capacity: { type: 'number' },
                  units_preview: { type: 'array', description: 'First 2 auto-generated units' },
                },
              },
            },
          },
        },
        400: { description: 'Validation error' },
      },
    },
  },

  '/api/resources/pools/{pool_id}': {
    get: {
      tags: ['Renewable Resource Pools'],
      summary: 'Get renewable resource pool detail',
      description: 'Returns full pool detail including all units with their live `current_status`, `block_bookings`, and active reservations. `pool_type: "renewable_resource_pool"` is always present.',
      parameters: [poolPathParam],
      responses: {
        200: {
          description: 'Detailed renewable resource pool',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  ...renewablePoolTypeField,
                  pool_id: { type: 'string' },
                  pool_name: { type: 'string' },
                  resource_type: { type: 'string' },
                  department: { type: 'string', nullable: true },
                  ward_id: { type: 'number', nullable: true },
                  ward: { type: 'string', nullable: true },
                  location: { type: 'string', nullable: true },
                  total_capacity: { type: 'number' },
                  available: { type: 'number' },
                  in_use: { type: 'number' },
                  in_maintenance: { type: 'number' },
                  utilization_rate: { type: 'number' },
                  units: { type: 'array', items: resourceUnitSchema, description: 'All units with live current_status' },
                },
              },
            },
          },
        },
        404: { description: 'Pool not found' },
      },
    },
    put: {
      tags: ['Renewable Resource Pools'],
      summary: 'Update a renewable resource pool',
      description: [
        'Updates the descriptive fields. Capacity and opening hours have their own endpoints (`PUT …/capacity`, `PUT …/weekly_template`).',
        '`ward_id` works like on `/api/pools`: it must be a ward of the pool\'s organization, `ward` is set from the ward\'s name, and `null` clears both.',
        'Unknown fields are rejected (400). Triggers a surgery-planning auto-run.',
      ].join('\n'),
      parameters: [poolPathParam],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              additionalProperties: false,
              properties: {
                pool_name: { type: 'string' },
                department: { type: 'string', nullable: true },
                ward_id: { type: 'number', nullable: true, example: 3, description: 'Optional Ward catalog id (/api/catalogs/wards), same as /api/pools. Must belong to the organization (400 otherwise).' },
                location: { type: 'string', nullable: true },
                status: { type: 'string', enum: ['OPERATIONAL', 'MAINTENANCE', 'DECOMMISSIONED'] },
                unit_fields: { ...unitFieldsDoc, description: 'Replaces the whole list. Units are re-mapped: removed fields are dropped from every unit, new fields get their default, kept fields keep their value. 409 if a kept value no longer fits a changed type.' },
              },
            },
            examples: {
              unitFields: { summary: 'Define custom unit fields', value: { unit_fields: unitFieldsDoc.example } },
              setWard: { summary: 'Put the pool in a ward', value: { ward_id: 3 } },
              clearWard: { summary: 'Remove the ward', value: { ward_id: null } },
              details: { summary: 'Rename and move', value: { pool_name: 'ICU Bed Pool (Block B)', location: 'Block B', status: 'OPERATIONAL' } },
            },
          },
        },
      },
      responses: {
        200: {
          description: 'Updated pool',
          content: { 'application/json': { example: { pool_type: 'renewable_resource_pool', pool_id: 'ICU-BED-101', pool_name: 'ICU Bed Pool', resource_type: 'BED', department: 'Critical Care', ward_id: 3, ward: 'ICU Ward A', location: 'Block B', total_capacity: 10, status: 'OPERATIONAL', weekly_template: {}, metadata: {} } } },
        },
        400: {
          description: 'Validation error',
          content: { 'application/json': { examples: {
            badWard: { value: { error: 'ward_id 99 does not exist in this organization' } },
            unknownField: { value: { error: "Unrecognized key(s) in object: 'total_capacity'" } },
            badFieldDefinition: { value: { error: 'unit_fields[].key must be snake_case (a-z, 0-9, _), starting with a letter, max 64 chars' } },
          } } },
        },
        409: {
          description: 'A unit value no longer fits the new unit_fields',
          content: { 'application/json': { example: { error: "Existing unit values don't fit the new unit_fields: BED-01.acuity_score = 3.5. Clear or change them first (PATCH /api/resources/units/{unit_id})." } } },
        },
        404: { description: 'Pool not found (or in another organization)', content: { 'application/json': { example: { error: 'Pool not found' } } } },
      },
    },
  },

  '/api/resources/pools/{pool_id}/capacity': {
    put: {
      tags: ['Renewable Resource Pools'],
      summary: 'Update total pool capacity',
      description: [
        'Increases or decreases the number of units in the pool.',
        '- **Increase**: auto-generates new AVAILABLE units with the pool\'s prefix/variant.',
        '- **Decrease**: removes the highest-suffix AVAILABLE units. Rejects if not enough AVAILABLE units exist.',
        '',
        '**Triggers planning auto-run** within 10 s.',
      ].join('\n'),
      parameters: [poolPathParam],
      requestBody: {
        content: {
          'application/json': {
            schema: {
              type: 'object',
              required: ['total_capacity'],
              properties: {
                total_capacity: { type: 'number', description: 'New target total (must be ≥ 0; decrease only removes AVAILABLE units)' },
                reason: { type: 'string', example: 'Seasonal demand increase' },
                effective_from: { type: 'string', example: '2026-08-01' },
              },
            },
          },
        },
      },
      responses: {
        200: {
          description: 'Capacity updated',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  ...renewablePoolTypeField,
                  pool_id: { type: 'string' },
                  total_capacity: { type: 'number' },
                  previous_capacity: { type: 'number' },
                  units_added: { type: 'array', items: { type: 'string' } },
                  units_removed: { type: 'array', items: { type: 'string' } },
                },
              },
            },
          },
        },
        409: { description: 'Not enough AVAILABLE units to reduce to requested capacity' },
      },
    },
  },

  '/api/resources/pools/{pool_id}/health': {
    get: {
      tags: ['Renewable Resource Pools'],
      summary: 'Get renewable resource pool health metrics',
      parameters: [poolPathParam],
      responses: {
        200: {
          description: 'Health metrics',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  ...renewablePoolTypeField,
                  pool_id: { type: 'string' },
                  current_utilization: { type: 'number' },
                  maintenance: { type: 'object' },
                  turnover: { type: 'object' },
                  projections: { type: 'object' },
                  alerts: { type: 'array' },
                },
              },
            },
          },
        },
      },
    },
  },

  '/api/resources/pools/{pool_id}/units': {
    post: {
      tags: ['Renewable Resource Pools'],
      summary: 'Add new units to an existing renewable resource pool',
      description: 'Manually adds specific units (providing their own unit_ids) to an existing pool. For auto-generated capacity expansion, use `PUT /capacity` instead. **Triggers planning auto-run** within 10 s.',
      parameters: [poolPathParam],
      requestBody: {
        content: {
          'application/json': {
            schema: {
              type: 'object',
              required: ['units'],
              properties: {
                units: {
                  type: 'array',
                  items: {
                    type: 'object',
                    required: ['unit_id'],
                    properties: {
                      unit_id: { type: 'string', example: 'ICU-11' },
                      variant: { type: 'string', default: 'STANDARD' },
                      attributes: { type: 'object' },
                    },
                  },
                },
              },
            },
          },
        },
      },
      responses: {
        200: {
          description: 'Units added',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  ...renewablePoolTypeField,
                  pool_id: { type: 'string' },
                  total_capacity: { type: 'number' },
                  previous_capacity: { type: 'number' },
                  units_added: { type: 'array' },
                },
              },
            },
          },
        },
      },
    },
  },

  '/api/resources/pools/{pool_id}/weekly_template': {
    put: {
      tags: ['Renewable Resource Pools'],
      summary: 'Set pool-level operating hours (weekly template)',
      description: 'Each day is an object with `hours`: a list of [start, end] pairs (24h HH:mm). Pass `{"hours":[]}` for a day to mark it as closed. **Triggers planning auto-run** within 10 s.',
      parameters: [poolPathParam],
      requestBody: {
        content: {
          'application/json': {
            schema: {
              type: 'object',
              required: ['weekly_template'],
              properties: {
                weekly_template: {
                  type: 'object',
                  example: {
                    monday:    { hours: [['08:00', '16:00']] },
                    tuesday:   { hours: [['08:00', '16:00']] },
                    wednesday: { hours: [['08:00', '16:00']] },
                    thursday:  { hours: [['08:00', '16:00']] },
                    friday:    { hours: [['08:00', '16:00']] },
                    saturday:  { hours: [['09:00', '14:00']] },
                    sunday:    { hours: [] },
                  },
                },
              },
            },
          },
        },
      },
      responses: {
        200: {
          description: 'Weekly template updated',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  ...renewablePoolTypeField,
                  pool_id: { type: 'string' },
                  pool_name: { type: 'string' },
                  weekly_template: { type: 'object' },
                },
              },
            },
          },
        },
        404: { description: 'Pool not found' },
      },
    },
  },

  // ─── Pool-level reservations (legacy JSON blob) ───────────────────────────────

  '/api/resources/pools/{pool_id}/reservations': {
    get: {
      tags: ['Renewable Resource Pools'],
      summary: 'List pool-level reservations (legacy)',
      description: 'Returns the pool-level JSON blob reservations. For per-unit reservations with full CRUD, use `/api/resources/units/{unit_id}/reservations` instead.',
      parameters: [poolPathParam],
      responses: { 200: { description: 'List of reservations' }, 404: { description: 'Pool not found' } },
    },
    post: {
      tags: ['Renewable Resource Pools'],
      summary: 'Add a pool-level reservation (legacy)',
      description: 'Appends a reservation to the pool-level JSON blob. For structured per-unit reservations, use `/api/resources/units/{unit_id}/reservations` instead. **Triggers planning auto-run** within 10 s.',
      parameters: [poolPathParam],
      requestBody: {
        content: {
          'application/json': {
            schema: {
              type: 'object',
              required: ['resource_id', 'start', 'end', 'type'],
              properties: {
                resource_id: { type: 'string', example: 'ICU-01', description: 'unit_id of the resource being reserved' },
                start: { type: 'string', example: '2026-07-02T10:00:00' },
                end: { type: 'string', example: '2026-07-05T12:00:00' },
                type: { type: 'string', example: 'patient', description: '"patient" | "maintenance" | custom string' },
              },
            },
          },
        },
      },
      responses: { 201: { description: 'Reservation created' }, 400: { description: 'Validation error' }, 404: { description: 'Pool not found' } },
    },
  },

  '/api/resources/pools/{pool_id}/reservations/{reservation_id}': {
    delete: {
      tags: ['Renewable Resource Pools'],
      summary: 'Delete a pool-level reservation (legacy)',
      description: '**Triggers planning auto-run** within 10 s.',
      parameters: [
        poolPathParam,
        { name: 'reservation_id', in: 'path', required: true, schema: { type: 'string' }, description: 'The `id` returned when the reservation was created' },
      ],
      responses: { 200: { description: 'Reservation deleted' }, 404: { description: 'Pool or reservation not found' } },
    },
  },

  // ─── Individual Resource Units ────────────────────────────────────────────────

  '/api/resources/units/{unit_id}': {
    patch: {
      tags: ['Resource Units'],
      summary: 'Update an individual resource unit',
      description: [
        'Updates the state of a single physical unit within a **renewable resource pool**.',
        '',
        '- Set `status` to manually place the unit in a base state.',
        '- Set `status_till` (ISO datetime) to mark the status as temporary — the unit auto-reverts to AVAILABLE after this datetime.',
        '- Update `block_bookings` to schedule recurring (`weekly`) or one-off (`date_range`) unavailability.',
        '',
        '`current_status` is always computed at read time — it is never stored.',
        '**Triggers planning auto-run** within 10 s.',
      ].join('\n'),
      parameters: [unitPathParam],
      requestBody: {
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                status: { type: 'string', enum: ['AVAILABLE', 'IN_USE', 'MAINTENANCE', 'RESERVED', 'BLOCKED'] },
                status_till: {
                  type: 'string',
                  nullable: true,
                  example: '2026-08-06T18:00',
                  description: 'ISO datetime (no offset = APP_TIMEZONE wall-clock time). After this time, current_status reverts to AVAILABLE. Pass null to clear.',
                },
                block_bookings: {
                  type: 'array',
                  items: blockBookingSchema,
                  description: 'Full replacement of block bookings. Each entry is either a date_range or weekly shape.',
                },
                variant: { type: 'string' },
                attributes: { type: 'object' },
                fields: {
                  type: 'object',
                  additionalProperties: true,
                  description: "Partial update of the unit's custom field values: only the keys sent change, `null` clears one. Keys must be defined in the pool's `unit_fields` and values must fit their type (400 otherwise).",
                  example: { acuity_score: 3.5, patient_id: 'PAT-001' },
                },
                reason: { type: 'string', description: 'Logged in response metadata' },
              },
            },
          },
        },
      },
      responses: {
        200: {
          description: 'Unit updated',
          content: {
            'application/json': {
              schema: resourceUnitSchema,
            },
          },
        },
        400: { description: 'Validation error' },
        404: { description: 'Unit not found' },
      },
    },
  },

  // ─── Per-unit reservations ────────────────────────────────────────────────────

  '/api/resources/units/{unit_id}/reservations': {
    get: {
      tags: ['Resource Units'],
      summary: 'List reservations for a resource unit',
      description: 'Returns all reservations for this unit. Filter by `status`. Ordered by `from_datetime` ascending.',
      parameters: [
        unitPathParam,
        { name: 'status', in: 'query', schema: { type: 'string', enum: ['ACTIVE', 'CANCELLED'] }, description: 'Filter by reservation status' },
      ],
      responses: {
        200: {
          description: 'List of unit reservations',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean', example: true },
                  data: { type: 'array', items: unitReservationSchema },
                },
              },
            },
          },
        },
        404: { description: 'Unit not found' },
      },
    },
    post: {
      tags: ['Resource Units'],
      summary: 'Create a reservation for a resource unit',
      description: [
        'Books a specific datetime range for this unit. While ACTIVE and covering the current time, `current_status` returns `RESERVED`.',
        'Use `reference_id` to link to a surgery_id or other external entity.',
        '**Triggers planning auto-run** within 10 s.',
      ].join('\n'),
      parameters: [unitPathParam],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              required: ['from_datetime', 'to_datetime'],
              properties: {
                from_datetime: { type: 'string', example: '2026-08-05T09:00', description: 'ISO datetime. Without an offset it is wall-clock time in APP_TIMEZONE; with Z or +hh:mm it is used as given' },
                to_datetime: { type: 'string', example: '2026-08-05T11:30', description: 'ISO datetime. Without an offset it is wall-clock time in APP_TIMEZONE; with Z or +hh:mm it is used as given' },
                reason: { type: 'string', example: 'Patient admission' },
                reference_id: { type: 'string', example: 'SURG-Rob-0014' },
              },
            },
          },
        },
      },
      responses: {
        201: {
          description: 'Reservation created',
          content: {
            'application/json': {
              schema: { type: 'object', properties: { success: { type: 'boolean' }, data: unitReservationSchema } },
            },
          },
        },
        400: { description: 'Validation error' },
        404: { description: 'Unit not found' },
      },
    },
  },

  '/api/resources/units/{unit_id}/reservations/{reservation_id}': {
    get: {
      tags: ['Resource Units'],
      summary: 'Get a unit reservation by ID',
      parameters: [unitPathParam, reservationPathParam],
      responses: {
        200: {
          description: 'Reservation detail',
          content: {
            'application/json': {
              schema: { type: 'object', properties: { success: { type: 'boolean' }, data: unitReservationSchema } },
            },
          },
        },
        404: { description: 'Reservation not found' },
      },
    },
    put: {
      tags: ['Resource Units'],
      summary: 'Update a unit reservation',
      description: 'Patch any field. Set `status: "CANCELLED"` to cancel without deleting. **Triggers planning auto-run** within 10 s.',
      parameters: [unitPathParam, reservationPathParam],
      requestBody: {
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                from_datetime: { type: 'string' },
                to_datetime: { type: 'string' },
                reason: { type: 'string' },
                reference_id: { type: 'string' },
                status: { type: 'string', enum: ['ACTIVE', 'CANCELLED'] },
              },
            },
          },
        },
      },
      responses: {
        200: { description: 'Reservation updated' },
        400: { description: 'Validation error' },
        404: { description: 'Reservation not found' },
      },
    },
    delete: {
      tags: ['Resource Units'],
      summary: 'Delete a unit reservation',
      description: 'Permanently removes the reservation. Prefer `PUT` with `status: "CANCELLED"` to keep history. **Triggers planning auto-run** within 10 s.',
      parameters: [unitPathParam, reservationPathParam],
      responses: {
        200: { description: 'Reservation deleted' },
        404: { description: 'Reservation not found' },
      },
    },
  },

  '/api/resources/units/{unit_id}/events': {
    get: {
      tags: ['Renewable Resource Pools'],
      summary: 'Change history of a unit',
      description: eventsDescription('unit') + '\nKept after the unit is removed (capacity decrease).',
      parameters: [unitPathParam, ...eventQueryParams],
      responses: eventResponses('Unit not found'),
    },
  },

  '/api/resources/pools/{pool_id}/events': {
    get: {
      tags: ['Renewable Resource Pools'],
      summary: 'Change history of a pool and its units',
      description: eventsDescription('pool') + '\nIncludes pool-level events (`unit_id: null`) and every unit event of the pool; narrow with `unit_id`.',
      parameters: [poolPathParam, ...eventQueryParams, { name: 'unit_id', in: 'query', schema: { type: 'string' }, description: 'Only this unit\'s events' }],
      responses: eventResponses('Pool not found'),
    },
  },
};

// ── Examples from the walk-through, attached to each operation ──────────────
type Examples = Record<string, { summary: string; description?: string; value: unknown }>;

function attachExamples(path: string, method: string, examples: { request?: Examples; responses?: Record<number, Examples> }) {
  const operation = (renewableResourcesDocs as any)[path]?.[method];
  if (!operation) throw new Error(`Swagger examples: no ${method.toUpperCase()} ${path}`);
  if (examples.request) {
    operation.requestBody = operation.requestBody ?? { required: true, content: { 'application/json': { schema: { type: 'object' } } } };
    const media = (operation.requestBody.content ??= {})['application/json'] ??= { schema: { type: 'object' } };
    delete media.example;
    media.examples = { ...(media.examples ?? {}), ...examples.request };
  }
  for (const [code, list] of Object.entries(examples.responses ?? {})) {
    const response = (operation.responses ??= {})[code] ??= { description: `HTTP ${code}` };
    const media = (response.content ??= {})['application/json'] ??= {};
    delete media.example;
    media.examples = { ...(media.examples ?? {}), ...list };
  }
}

attachExamples('/api/resources/pools', 'post', {
  request: { icuBeds: { summary: 'ICU bed pool with a ward and custom bed fields', description: 'Creates 2 beds (ICUA-01, ICUA-02). Each bed gets bed_id, acuity_score, patient_id, isolation, ventilator_capable and admitted_at, starting at their defaults.', value: X.createReq } },
  responses: {
    201: { icuBeds: { summary: 'Created: pool, units and unit_fields', value: X.createRes } },
    409: { unitIdTaken: { summary: 'unit_prefix "ICU" clashes with another pool\'s ICU-01', value: X.collision } },
  },
});
attachExamples('/api/resources/pools', 'get', {
  responses: { 200: { byWard: { summary: `GET /api/resources/pools?ward_id=${X.createRes.ward_id}`, value: X.list } } },
});
attachExamples('/api/resources/pools/{pool_id}', 'get', {
  responses: { 200: { icuBeds: { summary: 'Pool detail: one bed occupied, one in maintenance, one bariatric bed added', value: X.get } } },
});
attachExamples('/api/resources/pools/{pool_id}', 'put', {
  request: {
    addField: { summary: 'Add a field (last_cleaned_on) to every bed', description: 'Send the whole list. Existing values are kept; the new field starts at null on every unit.', value: X.fieldsUpdateReq },
    move: { summary: 'Move the pool to another location', value: X.poolUpdateReq },
    typeConflict: { summary: 'Make acuity_score an integer while a bed holds 2.5 (→ 409)', value: X.fieldsConflictReq },
  },
  responses: {
    200: { addField: { summary: 'Field added', value: X.fieldsUpdateRes }, move: { summary: 'Location changed', value: X.poolUpdateRes } },
    409: { typeConflict: { summary: 'A stored value doesn\'t fit the new type; nothing changed', value: X.fieldsConflict } },
  },
});
attachExamples('/api/resources/units/{unit_id}', 'patch', {
  request: {
    admit: { summary: 'Admit a patient to bed ICUA-01', value: X.admitReq },
    maintenance: { summary: 'Take bed ICUA-02 out until tomorrow 18:00, plus a weekly cleaning slot', value: X.maintReq },
    discharge: { summary: 'Discharge: free the bed and clear the patient fields', value: X.dischargeReq },
    badFields: { summary: 'Wrong type, unknown field and an option that doesn\'t exist (→ 400)', value: X.badFieldsReq },
  },
  responses: {
    200: {
      admit: { summary: 'Bed in use, patient fields set', value: X.admitRes },
      maintenance: { summary: 'Bed in maintenance (status_till returned in UTC)', value: X.maintRes },
      discharge: { summary: 'Bed free again', value: X.dischargeRes },
    },
    400: { badFields: { summary: 'Every problem named', value: X.badFields } },
  },
});
attachExamples('/api/resources/pools/{pool_id}/units', 'post', {
  request: { bariatric: { summary: 'Add one bariatric bed with its own field values', value: X.addUnitsReq } },
  responses: {
    200: { bariatric: { summary: 'Unit added; missing fields got their defaults', value: X.addUnitsRes } },
    409: { unitIdTaken: { summary: 'unit_id already used by any pool', value: X.collision } },
  },
});
attachExamples('/api/resources/units/{unit_id}/reservations', 'post', {
  request: { postOp: { summary: 'Hold bed ICUA-03 for post-op recovery (07:00–13:00 hospital time)', value: X.reservationReq } },
  responses: { 201: { postOp: { summary: 'Reservation created (ACTIVE)', value: X.reservationRes } } },
});
attachExamples('/api/resources/pools/{pool_id}/capacity', 'put', {
  request: {
    surge: { summary: 'Add a bed for the winter surge (3 → 4)', value: X.capUpReq },
    surgeOver: { summary: 'Remove it again (4 → 3); only AVAILABLE units are removed', value: X.capDownReq },
  },
  responses: { 200: { surge: { summary: 'ICUA-04 created', value: X.capUpRes }, surgeOver: { summary: 'ICUA-04 removed', value: X.capDownRes } } },
});
attachExamples('/api/resources/units/{unit_id}/events', 'get', {
  responses: {
    200: {
      fullHistory: { summary: 'GET …/units/ICUA-01/events: created, bed number set, admitted, discharged, acuity changed', description: 'Newest first. `changes` shows each field from → to; custom fields appear as fields.<key>.', value: X.unitEvents },
      removedUnit: { summary: 'GET …/units/ICUA-04/events: a unit removed by a capacity cut still has its history', value: X.removedUnitEvents },
    },
  },
});
attachExamples('/api/resources/pools/{pool_id}/events', 'get', {
  responses: {
    200: {
      todayCapacity: { summary: `?from=${X.today}&to=${X.today}&event_type=UNIT_CREATED,UNIT_REMOVED,POOL_CAPACITY_CHANGED`, description: 'One day (hospital time, `to` inclusive), only unit creation/removal and capacity changes.', value: X.poolEventsRange },
      latest: { summary: '?limit=5: the five most recent events of the pool and its units', value: X.poolEventsLatest },
    },
  },
});
