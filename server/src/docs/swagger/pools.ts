const demandMatrixItemSchema = {
  type: 'object',
  properties: {
    shift: { type: 'string', example: 'Morning', description: 'Shift name from the org Shift catalog' },
    monday: { type: 'number', example: 2 },
    tuesday: { type: 'number', example: 2 },
    wednesday: { type: 'number', example: 2 },
    thursday: { type: 'number', example: 2 },
    friday: { type: 'number', example: 2 },
    saturday: { type: 'number', example: 1 },
    sunday: { type: 'number', example: 1 },
  },
  required: ['shift', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'],
};

const blockBookingSchema = {
  type: 'object',
  description: 'Recurring weekly block — the resource is unavailable during this window every week on the specified day.',
  properties: {
    day: {
      type: 'string',
      enum: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'],
      example: 'monday',
    },
    start: { type: 'string', pattern: '^\\d{2}:\\d{2}$', example: '08:00' },
    end: { type: 'string', pattern: '^\\d{2}:\\d{2}$', example: '12:00' },
    reason: { type: 'string', example: 'Scheduled maintenance' },
  },
  required: ['day', 'start', 'end'],
};

const reservationSchema = {
  type: 'object',
  description: 'A specific-date reservation for this resource.',
  properties: {
    reservation_id: { type: 'string', example: 'RES-TRAPOO-0001', readOnly: true },
    date: { type: 'string', format: 'date', example: '2026-08-05', description: 'YYYY-MM-DD' },
    start_time: { type: 'string', pattern: '^\\d{2}:\\d{2}$', example: '09:00' },
    end_time: { type: 'string', pattern: '^\\d{2}:\\d{2}$', example: '11:30' },
    reason: { type: 'string', example: 'Surgery TRA-SUR-0014' },
    reference_id: { type: 'string', example: 'SURG-Rob-0014', description: 'Optional external reference, e.g. a surgery_id' },
    status: {
      type: 'string',
      enum: ['ACTIVE', 'CANCELLED', 'COMPLETED'],
      default: 'ACTIVE',
    },
    created_at: { type: 'string', format: 'date-time', readOnly: true },
    updated_at: { type: 'string', format: 'date-time', readOnly: true },
  },
  required: ['date', 'start_time', 'end_time'],
};

const poolResourceResponseSchema = {
  type: 'object',
  properties: {
    id: { type: 'integer', readOnly: true },
    resource_id: { type: 'string', example: 'TRA-BED-0001', readOnly: true },
    pool_id: { type: 'integer', readOnly: true },
    name: { type: 'string', example: 'OR Table 1' },
    description: { type: 'string', example: 'Primary operating room table' },
    status: {
      type: 'string',
      enum: ['AVAILABLE', 'RESERVED', 'BLOCKED', 'MAINTENANCE'],
      description: 'Manually-set base status. See `current_state` for the live derived value.',
      example: 'AVAILABLE',
    },
    current_state: {
      type: 'string',
      enum: ['AVAILABLE', 'RESERVED', 'BLOCKED', 'MAINTENANCE'],
      readOnly: true,
      description: [
        'Live state computed at read time, using the current date and time in `APP_TIMEZONE`:',
        '1. `RESERVED` — if any ACTIVE reservation covers the current time today.',
        '2. `BLOCKED` — if the current day+time falls in a `block_bookings` window.',
        '3. Stored `status` otherwise.',
      ].join('\n'),
      example: 'AVAILABLE',
    },
    weekly_template: {
      type: 'object',
      description: 'Day-keyed availability schedule. Each day maps to an array of `{start, end, role}` blocks (empty = off).',
      example: {
        monday: [{ start: '08:00', end: '20:00', role: 'OR Table' }],
        saturday: [],
        sunday: [],
      },
    },
    block_bookings: {
      type: 'array',
      items: blockBookingSchema,
      description: 'Recurring weekly blocks. Applied every week, overrides `status=AVAILABLE` for that window.',
      example: [{ day: 'monday', start: '12:00', end: '13:00', reason: 'Deep cleaning' }],
    },
    reservations: {
      type: 'array',
      items: reservationSchema,
      readOnly: true,
      description: 'All reservations for this resource, ordered by date then start_time.',
    },
    created_at: { type: 'string', format: 'date-time', readOnly: true },
    updated_at: { type: 'string', format: 'date-time', readOnly: true },
  },
};

/** Shared pool_type field included in every HR pool response */
const poolTypeField = {
  pool_type: {
    type: 'string',
    enum: ['human_resource_pool'],
    readOnly: true,
    description: 'Discriminator identifying this as a **human resource pool** — a named team of staff assigned to it via `pool_assignments`. Distinct from `renewable_resource_pool` (physical assets like beds/equipment).',
    example: 'human_resource_pool',
  },
};

const poolPathParam = { name: 'pool_id', in: 'path', required: true, schema: { type: 'string' }, example: 'TRA-SUR-0001' };
const resourcePathParam = { name: 'resource_id', in: 'path', required: true, schema: { type: 'string' }, example: 'TRA-BED-0001' };
const reservationPathParam = { name: 'reservation_id', in: 'path', required: true, schema: { type: 'string' }, example: 'RES-TRABET-0001' };

const staffFieldsDoc = {
  type: 'array',
  description:
    'Extra fields every staff member assigned to this pool gets in their `pool_fields`. Each entry: `key` (snake_case), optional `label`, `type` (`string`, `float` = any number such as 1.5, `number` = a whole number such as 4) and optional `default` (must fit the type; omitted = null).\n\n' +
    '**How staff get them**\n' +
    '- When a staff member is assigned to the pool (staff create, or `pool_assignments` on update), each key is added with its default.\n' +
    '- A key the staff member already has from another pool is **not added again**: it keeps its current value, and the first pool that brought it decides its type.\n' +
    '- Keys are removed only when a pool is unassigned: then every key that none of the remaining pools defines goes.\n' +
    '- Changing this list on `PUT /api/pools/{pool_id}` updates every member straight away: new keys are added at their default; a key taken off the list stays with the staff member (until they leave a pool). If a stored value no longer fits a changed type, nothing is saved and the response is 409. The response has `staff_fields_synced` = members changed.',
  items: {
    type: 'object',
    required: ['key', 'type'],
    properties: {
      key: { type: 'string', pattern: '^[a-z][a-z0-9_]{0,63}$', example: 'overtime_rate' },
      label: { type: 'string', example: 'Overtime rate' },
      type: { type: 'string', enum: ['string', 'float', 'number'], example: 'float' },
      default: { oneOf: [{ type: 'string' }, { type: 'number' }], nullable: true, example: 1.5 },
    },
  },
  example: [
    { key: 'badge_no', label: 'Badge number', type: 'string', default: 'NONE' },
    { key: 'overtime_rate', label: 'Overtime rate', type: 'float', default: 1.5 },
    { key: 'on_call_days', label: 'On-call days', type: 'number', default: 4 },
  ],
};

// Worked examples of staff pool fields (a Post-Op Recovery ward pool of the seed; values as returned by the API).
const allocationFieldDefs = [
  { key: 'competency_score', label: 'Competency (0-10)', type: 'number', default: 7 },
  { key: 'min_assignment', label: 'Min beds per block', type: 'number', default: 1 },
  { key: 'max_assignment', label: 'Max beds per block', type: 'number', default: 4 },
];
const staffFieldsExamples = {
  wardPoolWithFields: {
    summary: 'Ward pool with bed-allocation fields and two extra fields',
    description: 'Every staff member assigned to this pool gets competency_score 7, min_assignment 1, max_assignment 4, badge_no "NONE" and overtime_rate 1.5 in their pool_fields (keys they already have from another pool keep their value).',
    value: {
      organization_id: 5,
      pool_name: 'Post-Op Recovery Registered Nurses',
      department_id: 9,
      ward_id: 15,
      primary_role: 'Registered Nurse',
      staff_fields: [
        ...allocationFieldDefs,
        { key: 'badge_no', label: 'Badge number', type: 'string', default: 'NONE' },
        { key: 'overtime_rate', label: 'Overtime rate', type: 'float', default: 1.5 },
      ],
    },
  },
  floatPoolFields: {
    summary: 'Float pool sharing overtime_rate and adding on_call_days',
    description: 'A nurse already holding overtime_rate from a ward pool keeps that value when assigned here; only on_call_days is added.',
    value: {
      organization_id: 5,
      pool_name: 'Surgery Float Nurses',
      department_id: 9,
      primary_role: 'Registered Nurse',
      staff_fields: [
        { key: 'overtime_rate', label: 'Overtime rate', type: 'float', default: 2 },
        { key: 'on_call_days', label: 'On-call days', type: 'number', default: 4 },
      ],
    },
  },
  noFields: {
    summary: 'Pool without extra fields',
    value: { organization_id: 5, pool_name: 'Theatre Porters', department_id: 9, primary_role: 'Nursing Assistant' },
  },
};
const staffFieldsUpdateExamples = {
  addField: {
    summary: 'Add a field: every member gets it at once with its default',
    description: 'The full list is sent (it replaces the old one). Members get locker = "L-0"; a field left off the list (here overtime_rate) stays with the staff who have it.',
    value: {
      staff_fields: [
        ...allocationFieldDefs,
        { key: 'badge_no', label: 'Badge number', type: 'string', default: 'NONE' },
        { key: 'locker', label: 'Locker', type: 'string', default: 'L-0' },
      ],
    },
  },
  allocationDefaults: {
    summary: 'Set bed-allocation defaults for new members',
    description: 'Existing members keep their own values; staff assigned from now on get competency_score 8.',
    value: {
      staff_fields: [
        { key: 'competency_score', label: 'Competency (0-10)', type: 'number', default: 8 },
        { key: 'min_assignment', label: 'Min beds per block', type: 'number', default: 1 },
        { key: 'max_assignment', label: 'Max beds per block', type: 'number', default: 3 },
      ],
    },
  },
  typeChangeConflict: {
    summary: 'Change a type that breaks stored values (409)',
    description: 'locker holds "L-9" for a member; making it a number is refused and nothing is saved.',
    value: { staff_fields: [...allocationFieldDefs, { key: 'locker', label: 'Locker', type: 'number', default: 0 }] },
  },
};

export const poolsDocs = {
  '/api/pools': {
    get: {
      tags: ['Human Resource Pools'],
      summary: 'List human resource pools',
      description: [
        'Returns all **human resource pools** for the organisation.',
        '',
        'A human resource pool (HR pool) is a named team of clinical staff — e.g. "Trauma Surgical Team".',
        'Staff are linked to a pool via `Staff.pool_assignments` (a JSON array), not a relational FK.',
        'Each response item includes `pool_type: "human_resource_pool"` for unambiguous client-side differentiation',
        'from `/api/resources/pools` (renewable resource pools — physical assets).',
        '',
        '**Scheduling**: pool demand matrix → `shift_requirements` in scheduling payload.',
        '**Planning**: each pool becomes a resource entry in the per-department planning payload.',
      ].join('\n'),
      parameters: [
        { name: 'orgId', in: 'query', schema: { type: 'number' }, description: 'Filter by organization ID' },
      ],
      responses: {
        200: {
          description: 'List of human resource pools',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean', example: true },
                  data: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        ...poolTypeField,
                        pool_id: { type: 'string', example: 'TRA-SUR-0001' },
                        pool_name: { type: 'string', example: 'Trauma Surgical Team' },
                        department_id: { type: 'number' },
                        ward_id: { type: 'number', nullable: true, example: 2, description: 'Linked ward (optional)' },
                        ward: { type: 'string', nullable: true, example: 'Cardiac Ward', description: 'Ward name, set by the server from ward_id' },
                        location: { type: 'string' },
                        primary_role: { type: 'string', description: 'Clinical role this pool primarily covers (StaffTag name)' },
                        demand_hard: { type: 'boolean', example: true, description: 'Whether the roster solver must meet this pool\'s demand exactly (sent as pool_demand_hard). Default true.' },
                        staff_fields: staffFieldsDoc,
                        total_members: { type: 'number', description: 'Staff currently assigned via pool_assignments' },
                        weekly_hours: { type: 'number' },
                        static_pct: { type: 'number' },
                        dynamic_pct: { type: 'number' },
                        resources: { type: 'array', items: { type: 'string' }, description: 'Physical resource_ids belonging to this pool' },
                        metadata: { type: 'object' },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
    post: {
      tags: ['Human Resource Pools'],
      summary: 'Create a human resource pool',
      description: [
        'Creates a new **human resource pool** — a named clinical team within a department.',
        '',
        'Staff are NOT attached at creation time. They are linked later by updating their own `pool_assignments` field via `PUT /api/staff/:staff_id`.',
        '',
        '**Triggers planning auto-run** within 10 s of creation.',
        '**Triggers scheduling auto-run** within 10 s of creation.',
      ].join('\n'),
      requestBody: {
        content: {
          'application/json': {
            schema: {
              type: 'object',
              required: ['organization_id', 'pool_name'],
              properties: {
                organization_id: { type: 'number' },
                pool_name: { type: 'string', example: 'Trauma Surgical Team' },
                department_id: { type: 'number' },
                ward_id: { type: 'number', nullable: true, example: 2, description: 'Optional ward from /api/catalogs/wards (same organization, else 400). Not linked to the department. The server sets `ward` from it.' },
                location: { type: 'string' },
                primary_role: { type: 'string', description: 'Primary clinical role (must match a StaffTag name)', example: 'Senior Surgeon' },
                demand_hard: { type: 'boolean', default: true, example: true, description: 'true (default): the roster solver must meet this pool\'s demand exactly (hard rule). false: demand is a soft target the solver tries to meet. Sent to the solver as pool_demand_hard[pool_id].' },
                staff_fields: staffFieldsDoc,
                static_pct: { type: 'number', default: 50, description: 'Target % of STATIC contract staff in this pool' },
                dynamic_pct: { type: 'number', default: 50, description: 'Target % of DYNAMIC contract staff in this pool' },
                metadata: { type: 'object' },
                demand_matrix: { type: 'array', items: demandMatrixItemSchema, description: 'Initial shift demand config (optional — can be set later via PUT /demand)' },
              },
            },
            examples: staffFieldsExamples,
          },
        },
      },
      responses: {
        201: {
          description: 'Human resource pool created',
          content: {
            'application/json': {
              example: {
                success: true,
                data: {
                  pool_type: 'human_resource_pool',
                  id: 112,
                  organization_id: 5,
                  pool_id: 'POS-REC-0024',
                  pool_name: 'Post-Op Recovery Registered Nurses',
                  department_id: 9,
                  department: 'Surgery',
                  ward_id: 15,
                  ward: 'Post-Op Recovery Ward',
                  primary_role: 'Registered Nurse',
                  demand_hard: true,
                  staff_fields: [
                    ...allocationFieldDefs,
                    { key: 'badge_no', label: 'Badge number', type: 'string', default: 'NONE' },
                    { key: 'overtime_rate', label: 'Overtime rate', type: 'float', default: 1.5 },
                  ],
                },
                message: 'Pool created successfully',
              },
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean', example: true },
                  data: {
                    type: 'object',
                    properties: {
                      ...poolTypeField,
                      pool_id: { type: 'string' },
                      pool_name: { type: 'string' },
                    },
                  },
                  message: { type: 'string', example: 'Pool created successfully' },
                },
              },
            },
          },
        },
        409: { description: 'Pool name already exists for this org' },
        400: {
          description: 'Invalid staff_fields (or other validation error)',
          content: { 'application/json': { example: { error: 'staff_fields[].key must be snake_case (a-z, 0-9, _), starting with a letter, max 64 chars, staff_fields[].type must be string, float or number, staff_fields "days" default: pool_fields.days must be a whole number' } } },
        },
      },
    },
  },

  '/api/pools/{pool_id}': {
    get: {
      tags: ['Human Resource Pools'],
      summary: 'Get human resource pool detail',
      description: 'Returns full pool detail including assigned staff members, physical resources, weekly demand coverage, and `pool_type: "human_resource_pool"`.',
      parameters: [poolPathParam],
      responses: {
        200: {
          description: 'Detailed human resource pool',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean', example: true },
                  data: {
                    type: 'object',
                    properties: {
                      ...poolTypeField,
                      pool_id: { type: 'string' },
                      pool_name: { type: 'string' },
                      total_members: { type: 'number' },
                      employees: {
                        type: 'array',
                        items: {
                          type: 'object',
                          properties: {
                            staff_id: { type: 'string' },
                            name: { type: 'string' },
                            role: { type: 'string' },
                            contract_type: { type: 'string', enum: ['STATIC', 'DYNAMIC'] },
                          },
                        },
                      },
                      resources: { type: 'array', description: 'Physical resources (pool_resources) attached to this pool' },
                      coverage: { type: 'object', description: 'Weekly demand vs actual coverage per shift' },
                    },
                  },
                },
              },
            },
          },
        },
        404: { description: 'Pool not found' },
      },
    },
    put: {
      tags: ['Human Resource Pools'],
      summary: 'Update a human resource pool',
      description: 'Updates pool metadata. **Triggers both planning and scheduling auto-runs** within 10 s.',
      parameters: [poolPathParam],
      requestBody: {
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                pool_name: { type: 'string' },
                department_id: { type: 'number' },
                ward_id: { type: 'number', nullable: true, example: 2, description: 'Set or change the ward; `null` clears ward_id and ward.' },
                location: { type: 'string' },
                primary_role: { type: 'string' },
                demand_hard: { type: 'boolean', example: false, description: 'Change whether this pool\'s demand is a hard rule for the roster solver.' },
                staff_fields: { ...staffFieldsDoc, description: 'Replaces the pool\'s staff fields and updates every member\'s pool_fields (see POST /api/pools). 409 if a stored value no longer fits a changed type; nothing is saved then.' },
                static_pct: { type: 'number' },
                dynamic_pct: { type: 'number' },
                metadata: { type: 'object' },
              },
            },
            examples: {
              ...staffFieldsUpdateExamples,
              demandSoft: { summary: 'Other changes (no staff_fields): members untouched', value: { demand_hard: false } },
            },
          },
        },
      },
      responses: {
        200: {
          description: 'Pool updated',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean' },
                  data: { type: 'object', properties: { ...poolTypeField } },
                  staff_fields_synced: { type: 'integer', description: 'Only when staff_fields was sent: members whose pool_fields changed.' },
                  message: { type: 'string' },
                },
              },
              example: {
                success: true,
                data: {
                  pool_type: 'human_resource_pool',
                  pool_id: 'POS-REC-0024',
                  pool_name: 'Post-Op Recovery Registered Nurses',
                  staff_fields: [
                    ...allocationFieldDefs,
                    { key: 'badge_no', label: 'Badge number', type: 'string', default: 'NONE' },
                    { key: 'locker', label: 'Locker', type: 'string', default: 'L-0' },
                  ],
                },
                staff_fields_synced: 26,
                message: 'Pool updated successfully',
              },
            },
          },
        },
        400: {
          description: 'Invalid staff_fields',
          content: { 'application/json': { example: { error: 'staff_fields "competency_score" is used by bed allocation and must have type number' } } },
        },
        404: { description: 'Pool not found' },
        409: {
          description: 'A stored member value no longer fits a changed type; nothing was saved',
          content: { 'application/json': { example: { error: 'Existing staff values don\'t fit the new types: STAFF-IS-0002.locker = "L-9"' } } },
        },
      },
    },
  },

  '/api/pools/{pool_id}/demand': {
    get: {
      tags: ['Human Resource Pools'],
      summary: 'Get demand configuration',
      description: 'Returns the most recent shift demand config for this HR pool. The demand matrix drives `shift_requirements` in the scheduling payload.',
      parameters: [poolPathParam],
      responses: {
        200: { description: 'Most recent demand config' },
        404: { description: 'Pool or demand config not found' },
      },
    },
    put: {
      tags: ['Human Resource Pools'],
      summary: 'Update demand configuration',
      description: [
        'Creates a new demand config row (history is preserved). The shift `name` is looked up in the org Shift catalog',
        'and converted to its `alias` before being sent to the scheduling solver.',
        '',
        '**Triggers both planning and scheduling auto-runs** within 10 s.',
      ].join('\n'),
      parameters: [poolPathParam],
      requestBody: {
        content: {
          'application/json': {
            schema: {
              type: 'object',
              required: ['effective_from', 'demand_matrix'],
              properties: {
                effective_from: { type: 'string', format: 'date', example: '2026-08-01' },
                effective_to: { type: 'string', format: 'date', example: '2026-12-31' },
                demand_matrix: { type: 'array', items: demandMatrixItemSchema },
              },
            },
          },
        },
      },
      responses: {
        200: { description: 'Demand updated' },
        404: { description: 'Pool not found' },
      },
    },
  },

  '/api/pools/{pool_id}/shortages': {
    get: {
      tags: ['Human Resource Pools'],
      summary: 'Get shortage alerts for a pool',
      parameters: [poolPathParam],
      responses: {
        200: { description: 'List of shortage alerts' },
      },
    },
  },

  // ─── HR Pool Resources (physical assets within an HR pool) ───────────────────

  '/api/pools/{pool_id}/resources': {
    get: {
      tags: ['HR Pool Resources'],
      summary: 'List physical resources in an HR pool',
      description: [
        'Returns all physical resources (e.g. OR tables, ICU beds, equipment) that belong to this **human resource pool**.',
        '',
        'These are **not** renewable resource pool units — they are operational assets scoped to a specific clinical team.',
        'Each resource has a `weekly_template` (availability window) and `block_bookings` (recurring unavailability).',
        'The live `current_state` is computed at read time: active reservation → RESERVED; block_booking match → BLOCKED; else stored status.',
        '',
        '**Planning**: each resource\'s `weekly_template` is sent in the per-pool planning payload.',
        '**Triggers planning auto-run** on create / update / delete.',
      ].join('\n'),
      parameters: [poolPathParam],
      responses: {
        200: {
          description: 'List of HR pool physical resources',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean', example: true },
                  data: { type: 'array', items: poolResourceResponseSchema },
                },
              },
            },
          },
        },
        404: { description: 'Pool not found' },
      },
    },
    post: {
      tags: ['HR Pool Resources'],
      summary: 'Add a physical resource to an HR pool',
      description: 'Creates a new physical resource (e.g. an OR table, ICU bed, or piece of equipment) and associates it with the HR pool. `resource_id` is auto-generated. **Triggers planning auto-run** within 10 s.',
      parameters: [poolPathParam],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              required: ['name'],
              properties: {
                name: { type: 'string', example: 'OR Table 1' },
                description: { type: 'string', example: 'Primary operating room table' },
                status: {
                  type: 'string',
                  enum: ['AVAILABLE', 'RESERVED', 'BLOCKED', 'MAINTENANCE'],
                  default: 'AVAILABLE',
                  description: 'Base status. At runtime, `current_state` may override this based on reservations or block_bookings.',
                },
                weekly_template: {
                  type: 'object',
                  description: 'Day-keyed schedule. Each day: array of `{start, end, role}` blocks; empty array = off.',
                  example: { monday: [{ start: '08:00', end: '20:00', role: 'OR Table' }], saturday: [], sunday: [] },
                },
                block_bookings: {
                  type: 'array',
                  items: blockBookingSchema,
                  description: 'Recurring weekly unavailability windows.',
                  example: [{ day: 'monday', start: '12:00', end: '13:00', reason: 'Deep cleaning' }],
                },
              },
            },
          },
        },
      },
      responses: {
        201: { description: 'Resource created' },
        400: { description: 'Validation error' },
        404: { description: 'Pool not found' },
      },
    },
  },

  '/api/pools/{pool_id}/resources/{resource_id}': {
    get: {
      tags: ['HR Pool Resources'],
      summary: 'Get HR pool resource detail',
      description: 'Returns full resource detail including `weekly_template`, `block_bookings`, all `reservations`, and the live `current_state`.',
      parameters: [poolPathParam, resourcePathParam],
      responses: {
        200: {
          description: 'Resource detail',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean', example: true },
                  data: poolResourceResponseSchema,
                },
              },
            },
          },
        },
        404: { description: 'Resource not found' },
      },
    },
    put: {
      tags: ['HR Pool Resources'],
      summary: 'Update an HR pool resource',
      description: 'Any combination of fields may be patched. To manually override the live state, set `status` (e.g. `MAINTENANCE`). To add recurring unavailability, update `block_bookings`. For specific-date reservations, use the `/reservations` sub-resource. **Triggers planning auto-run** within 10 s.',
      parameters: [poolPathParam, resourcePathParam],
      requestBody: {
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                description: { type: 'string' },
                status: { type: 'string', enum: ['AVAILABLE', 'RESERVED', 'BLOCKED', 'MAINTENANCE'] },
                weekly_template: { type: 'object' },
                block_bookings: { type: 'array', items: blockBookingSchema },
              },
            },
          },
        },
      },
      responses: {
        200: { description: 'Resource updated' },
        400: { description: 'Validation error' },
        404: { description: 'Resource not found' },
      },
    },
    delete: {
      tags: ['HR Pool Resources'],
      summary: 'Delete an HR pool resource',
      description: 'Deletes the resource and all its reservations (cascade). **Triggers planning auto-run** within 10 s.',
      parameters: [poolPathParam, resourcePathParam],
      responses: {
        200: { description: 'Resource deleted' },
        404: { description: 'Resource not found' },
      },
    },
  },

  '/api/pools/{pool_id}/resources/{resource_id}/reservations': {
    get: {
      tags: ['HR Pool Resources'],
      summary: 'List reservations for an HR pool resource',
      description: 'Returns specific-date reservations. Filter by `date` (single day) or `status`. Ordered by date then start_time.',
      parameters: [
        poolPathParam,
        resourcePathParam,
        { name: 'date', in: 'query', required: false, description: 'Filter to a specific date (YYYY-MM-DD)', schema: { type: 'string', format: 'date' } },
        { name: 'status', in: 'query', required: false, description: 'Filter by reservation status', schema: { type: 'string', enum: ['ACTIVE', 'CANCELLED', 'COMPLETED'] } },
      ],
      responses: {
        200: {
          description: 'List of reservations',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  success: { type: 'boolean', example: true },
                  data: { type: 'array', items: reservationSchema },
                },
              },
            },
          },
        },
        404: { description: 'Resource not found' },
      },
    },
    post: {
      tags: ['HR Pool Resources'],
      summary: 'Create a reservation for an HR pool resource',
      description: [
        'Books a specific date+time window for this physical resource. While the booking is ACTIVE and covers the current time (in `APP_TIMEZONE`),',
        '`current_state` on the resource will return `"RESERVED"` regardless of the stored `status` field.',
        '',
        'Use `reference_id` to link the reservation to an external entity (e.g. a `surgery_id`).',
      ].join('\n'),
      parameters: [poolPathParam, resourcePathParam],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              required: ['date', 'start_time', 'end_time'],
              properties: {
                date: { type: 'string', format: 'date', example: '2026-08-05' },
                start_time: { type: 'string', pattern: '^\\d{2}:\\d{2}$', example: '09:00' },
                end_time: { type: 'string', pattern: '^\\d{2}:\\d{2}$', example: '11:30' },
                reason: { type: 'string', example: 'Cardiothoracic surgery' },
                reference_id: { type: 'string', example: 'SURG-Rob-0014' },
                status: { type: 'string', enum: ['ACTIVE', 'CANCELLED', 'COMPLETED'], default: 'ACTIVE' },
              },
            },
          },
        },
      },
      responses: {
        201: { description: 'Reservation created' },
        400: { description: 'Validation error' },
        404: { description: 'Resource not found' },
      },
    },
  },

  '/api/pools/{pool_id}/resources/{resource_id}/reservations/{reservation_id}': {
    get: {
      tags: ['HR Pool Resources'],
      summary: 'Get reservation',
      parameters: [poolPathParam, resourcePathParam, reservationPathParam],
      responses: {
        200: {
          description: 'Reservation detail',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: { success: { type: 'boolean' }, data: reservationSchema },
              },
            },
          },
        },
        404: { description: 'Reservation not found' },
      },
    },
    put: {
      tags: ['HR Pool Resources'],
      summary: 'Update reservation',
      description: 'Patch any field. Set `status: "CANCELLED"` to cancel without deleting the record.',
      parameters: [poolPathParam, resourcePathParam, reservationPathParam],
      requestBody: {
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                date: { type: 'string', format: 'date' },
                start_time: { type: 'string', pattern: '^\\d{2}:\\d{2}$' },
                end_time: { type: 'string', pattern: '^\\d{2}:\\d{2}$' },
                reason: { type: 'string' },
                reference_id: { type: 'string' },
                status: { type: 'string', enum: ['ACTIVE', 'CANCELLED', 'COMPLETED'] },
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
      tags: ['HR Pool Resources'],
      summary: 'Delete reservation',
      description: 'Permanently removes the reservation. To keep history, prefer `PUT` with `status: "CANCELLED"` instead.',
      parameters: [poolPathParam, resourcePathParam, reservationPathParam],
      responses: {
        200: { description: 'Reservation deleted' },
        404: { description: 'Reservation not found' },
      },
    },
  },
};
