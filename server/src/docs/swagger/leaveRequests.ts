import { OpenAPIV3 } from 'openapi-types';

const entitlementKeyProperty: OpenAPIV3.SchemaObject = {
  type: 'string',
  pattern: '^(yearly|monthly)Entitled([A-Z][A-Za-z0-9]*)?Leaves$',
  description:
    'Key this leave type uses in Contract.configuration.annualEntitlements ' +
    '(`<yearly|monthly>Entitled[Name]Leaves`). Optional on create: derived from `name` as a yearly key ' +
    '(e.g. "Annual Leave" -> `yearlyEntitledAnnualLeaves`); send it to pick a monthly key or a different name. ' +
    'Unique per organization. Not changed automatically when the leave type is renamed, and cannot be changed ' +
    'at all (409) once leave/shift requests use this leave type; staff requests reference leave types by this key.',
};

const effectiveFromProperty: OpenAPIV3.SchemaObject = {
  type: 'string',
  format: 'date',
  description:
    'Date (YYYY-MM-DD) from which staff balances for this leave type are topped up with the contract value. Monthly keys: every month ' +
    'on this date\'s day of the month (29-31 fall on the last day of shorter months); yearly keys: once a year on this date\'s day and month. ' +
    'Only while the leave type is ACTIVE. A monthly top-up is skipped if its date is within 28 days of the staff member joining. ' +
    'Defaults to 1 January of the current year.',
};

const leaveTypeExample = {
  id: 5,
  organization_id: 1,
  name: 'Annual Leave',
  description: 'Yearly entitled leave',
  status: 'ACTIVE',
  entitlement_key: 'yearlyEntitledLeaves',
  effective_from: '2026-01-01',
  created_at: '2026-12-13T09:52:39.227Z',
  updated_at: '2026-12-13T09:52:39.227Z',
};

/** A request as every staff-request endpoint returns it (formatStaffRequest). LEAVE, waiting for the supervisor. */
const staffRequestExample = {
  id: '5b1e9c2a-4f3d-4a8e-9d17-0c6f2a8b3e41',
  staff_name: 'Nurse Ava Chen',
  staff_department: 'Surgery',
  staff_designation: 'Charge Nurse',
  can_review: false,
  organization_id: 1,
  staff_id: 'STAFF-NA-0001',
  request_category: 'LEAVE',
  leave_type_key: 'yearlyEntitledLeaves',
  leave_type_name: 'Annual Leave',
  shift: 'V',
  start_date: '2027-03-01',
  end_date: '2027-03-05',
  status: 'PENDING',
  reason: 'Family event',
  requested_by: 11,
  updated_by: null,
  pool_id: null,
  metadata: { pool_id: null, requested_by: 11, supervisor_user_ids: [24] },
  created_at: '2026-12-24T08:00:00.000Z',
  updated_at: '2026-12-24T08:00:00.000Z',
};

const reviewedMetadata = {
  pool_id: null,
  requested_by: 11,
  supervisor_user_ids: [24],
  updated_by: 24,
  reviewed_at: '2026-12-26T09:30:00.000Z',
};

/** LEAVE approved by the supervisor: 5 days deducted. */
const approvedLeaveExample = {
  ...staffRequestExample,
  status: 'APPROVED',
  updated_by: 24,
  metadata: {
    ...reviewedMetadata,
    entitlement_deduction: { applied: true, key: 'yearlyEntitledLeaves', days: 5, before: 25, after: 20 },
  },
  updated_at: '2026-12-26T09:30:00.000Z',
};

/** LEAVE rejected by the supervisor: balances unchanged. */
const rejectedLeaveExample = {
  ...staffRequestExample,
  status: 'REJECTED',
  updated_by: 24,
  metadata: reviewedMetadata,
  updated_at: '2026-12-26T09:30:00.000Z',
};

const staffRequestFieldNotes =
  '`leave_type_key` is the leave type\'s `entitlement_key` (stable); `leave_type_name` is its *current* display name. ' +
  '`can_review` is true when the caller may approve/reject this request now. ' +
  'Approved LEAVE and every SHIFT PREFERENCE carry `metadata.entitlement_deduction`; swaps carry `metadata.swap: true` and their `stage`.';

const idParam: OpenAPIV3.ParameterObject = { name: 'id', in: 'path', required: true, schema: { type: 'number' } };
const requestIdParam: OpenAPIV3.ParameterObject = {
  name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' },
  example: '5b1e9c2a-4f3d-4a8e-9d17-0c6f2a8b3e41', description: 'Staff request id (UUID)',
};

/** SHIFT PREFERENCE: approved automatically on apply, 3 days deducted. */
const shiftRequestExample = {
  ...staffRequestExample,
  id: 'd04a7e63-91b2-4c5f-8a3e-7f19b6c2d580',
  request_category: 'SHIFT',
  leave_type_key: null,
  leave_type_name: null,
  shift: 'N',
  pool_id: 'OR-NUR-0001',
  start_date: '2027-01-10',
  end_date: '2027-01-12',
  reason: 'Prefer nights this week',
  status: 'APPROVED',
  metadata: {
    pool_id: 'OR-NUR-0001',
    requested_by: 11,
    supervisor_user_ids: [24],
    auto_approved: true,
    reviewed_at: '2026-12-24T08:00:00.000Z',
    entitlement_deduction: { applied: true, charged_on: 'APPLY', key: 'yearlyEntitledPreferredShifts', days: 3, before: 12, after: 9 },
  },
};

/** SWAP: submitted, waiting for the supervisor (stage SUPERVISOR). */
const swapRequestExample = {
  ...staffRequestExample,
  id: '8f2c4d17-6b3a-4e90-b5d1-2a7e9c0f6b38',
  request_category: 'SHIFT',
  leave_type_key: null,
  leave_type_name: null,
  shift: 'D',
  start_date: '2027-01-15',
  end_date: '2027-01-15',
  reason: 'Appointment during the day',
  metadata: {
    pool_id: null,
    requested_by: 11,
    swap: true,
    stage: 'SUPERVISOR',
    target_staff_id: 42,
    target_staff_code: 'STAFF-NB-0002',
    target_colleague_name: 'Nurse Ben Okafor',
    target_user_ids: [31],
    supervisor_user_ids: [24],
    admin_user_ids: [1],
    own_shift: 'D',
    preferred_shift: 'N',
  },
};

/** SWAP: supervisor approved, waiting for a hospital admin (still PENDING, stage ADMIN). */
const swapAtAdminExample = {
  ...swapRequestExample,
  updated_by: 24,
  metadata: {
    ...swapRequestExample.metadata,
    stage: 'ADMIN',
    updated_by: 24,
    supervisor_decision: { by: 24, status: 'APPROVED', at: '2026-12-26T09:30:00.000Z' },
  },
};

/** SWAP: final approval by a hospital admin. */
const swapApprovedExample = {
  ...swapAtAdminExample,
  status: 'APPROVED',
  updated_by: 1,
  metadata: {
    ...swapAtAdminExample.metadata,
    updated_by: 1,
    reviewed_at: '2026-12-27T10:00:00.000Z',
    admin_decision: { by: 1, status: 'APPROVED', at: '2026-12-27T10:00:00.000Z' },
    roster_swap: { applied_dates: ['2027-01-15'], not_rostered_dates: [], at: '2026-12-27T10:00:00.000Z' },
  },
};

/** SWAP: declined by the supervisor. */
const swapRejectedExample = {
  ...swapRequestExample,
  status: 'REJECTED',
  updated_by: 24,
  metadata: {
    ...swapRequestExample.metadata,
    updated_by: 24,
    reviewed_at: '2026-12-26T09:30:00.000Z',
    supervisor_decision: { by: 24, status: 'REJECTED', at: '2026-12-26T09:30:00.000Z' },
  },
};

/** Tag description shown at the top of the StaffRequests section in Swagger UI. */
export const staffRequestsTag: OpenAPIV3.TagObject = {
  name: 'StaffRequests',
  description:
    'Staff ask for **leave**, a **preferred shift**, or a **shift swap**. Leave is approved or rejected by the supervisor; ' +
    'a preferred shift is **approved automatically** when it passes every check; a swap needs the supervisor and then an admin. ' +
    'Approved requests are sent to the rostering solver for the next roster.\n\n' +
    '| I want to… | Call | Body / query |\n' +
    '|---|---|---|\n' +
    '| Take leave | `POST /api/staff-requests` | `request_category: "LEAVE"`, `leave_type_key` (see example *leave*) |\n' +
    '| List the shifts I can ask for | `GET /api/catalogs/shift?orgId=<org>` | use each ACTIVE row\'s `alias` as `shift` |\n' +
    '| Work a particular shift on some days | `POST /api/staff-requests` | `request_category: "SHIFT"`, `shift` = an `alias` from the Shift catalog (example *preferredShift*). Approved at once, days deducted |\n' +
    '| Find who could swap with me (before requesting) | `POST /api/staff-requests/swap-feasibility` | `{ staff_id, date, shift }`: the solver lists colleagues and the rules each swap would break |\n' +
    '| Swap a shift with a colleague | `POST /api/staff-requests` | `request_category: "SHIFT"`, `shift` = my shift alias + `swap: { target_staff_id, preferred_shift }` (example *shiftSwap*) |\n' +
    '| See my own requests | `GET /api/staff-requests?staffId=<my staff id>` | add `&status=PENDING` for only open ones |\n' +
    '| See what I have to review (supervisor/admin) | `GET /api/staff-requests?status=PENDING` | rows with `can_review: true` are yours to decide |\n' +
    '| See whose requests I supervise | `GET /api/staff-requests/team` | |\n' +
    '| Open one request | `GET /api/staff-requests/{id}` | |\n' +
    '| Approve or reject leave / a swap | `PUT /api/staff-requests/{id}` | exactly `{ "status": "APPROVED" }` or `{ "status": "REJECTED" }` |\n' +
    '| See how many preferred shifts I have left | `GET /api/staff/{id}` | `availableEntitlements`, e.g. `yearlyEntitledPreferredShifts` |\n' +
    '| Withdraw my pending request | `DELETE /api/staff-requests/{id}` | PENDING only (a preferred shift is never pending) |\n\n' +
    '**Shift values are not fixed.** `shift` and `swap.preferred_shift` must be the `alias` of an ACTIVE shift in the ' +
    'organization\'s Shift catalog (`/api/catalogs/shift`), so each hospital defines its own. There are no built-in values: ' +
    'time off is a LEAVE request (stored as `"V"`, Vacation). The aliases in these examples (`D` Day, `E` Early, `L` Late, `N` Night) are the seeded ' +
    'demo catalog; replace them with your own.\n\n' +
    '**Preferred shift**:\n\n' +
    '- **Dates**: `start_date` must be the day after tomorrow (today in `APP_TIMEZONE`, e.g. Asia/Kolkata) or later: not a past day, today or tomorrow (400).\n' +
    '- **Balance**: the staff member must hold a PreferredShifts key with enough left. The number of days (start to end, inclusive) is taken off a ' +
    '`<yearly|monthly>Entitled[Name]PreferredShifts` key in the staff member\'s `availableEntitlements` ' +
    '(e.g. `yearlyEntitledPreferredShifts`, `monthlyEntitledPreferredShifts`; legacy `preferredShiftsPerYear` also works). ' +
    'Send `entitlement_key` to pick one; otherwise the first held key with enough left is used, monthly keys before yearly. ' +
    'No such key: 400. 0 or too few left: 409. Nothing is saved in either case.\n' +
    '- **Auto-approval**: when every check passes, the request is saved as **APPROVED** right away (no supervisor needed, ' +
    '`metadata.auto_approved: true`) and the days are deducted in the same transaction. Like any decided request it can\'t be ' +
    'reviewed again or withdrawn.\n' +
    '- The approved shift is then sent to the solver for every date in the range, in the given pool if `pool_id` is set.\n\n' +
    '**Shift swap**: the supervisor approves first, then a hospital admin gives final approval, which **swaps the two staff ' +
    'directly in the stored roster** (no rostering re-run): on each swap date they exchange pool and shift. The roster must still ' +
    'show the requester on `shift` and the colleague on `preferred_shift` (409 otherwise). Dates in a month with no roster yet ' +
    'are applied when that month is rostered. Swaps don\'t use any entitlement.',
};

export const leaveRequestsDocs: OpenAPIV3.PathsObject = {
  '/api/catalogs/leave_types': {
    post: {
      tags: ['Catalogs'],
      summary: 'Create Leave Type',
      requestBody: {
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                organization_id: { type: 'number' },
                name: { type: 'string', example: 'Annual Leave' },
                description: { type: 'string', example: 'Paid annual leave' },
                status: { type: 'string', example: 'ACTIVE' },
                entitlement_key: { ...entitlementKeyProperty, example: 'yearlyEntitledAnnualLeaves' },
                effective_from: { ...effectiveFromProperty, example: '2026-04-01' },
              },
              required: ['organization_id', 'name'],
            },
            examples: {
              derivedKey: {
                summary: 'Yearly key derived from the name, top-up every 1 January',
                value: { organization_id: 1, name: 'Casual Leave', description: 'Short-notice leave', status: 'ACTIVE' },
              },
              monthlyKey: {
                summary: 'Monthly key, topped up on the 15th of every month from April',
                value: {
                  organization_id: 1,
                  name: 'Paid Leave',
                  description: 'Monthly paid leave',
                  status: 'ACTIVE',
                  entitlement_key: 'monthlyEntitledPayedLeaves',
                  effective_from: '2026-04-15',
                },
              },
            },
          },
        },
      },
      responses: {
        201: {
          description: 'Created. `entitlement_key` and `effective_from` are always set in the response (derived / defaulted when omitted).',
          content: { 'application/json': { example: { success: true, data: leaveTypeExample, message: 'Leave type created successfully' } } },
        },
        400: {
          description: 'Validation error, or no `entitlement_key` could be derived from `name` (e.g. non-ASCII name): send one explicitly',
          content: {
            'application/json': {
              example: { error: 'Could not derive entitlement_key from this name; please provide one, e.g. yearlyEntitledAnnualLeaves.' },
            },
          },
        },
        409: {
          description: 'Name or `entitlement_key` already used by another leave type in this organization',
          content: { 'application/json': { example: { error: 'Another leave type in this organization already uses this entitlement_key.' } } },
        },
      },
    },
    get: {
      tags: ['Catalogs'],
      summary: 'Get Leave Types',
      parameters: [{ name: 'orgId', in: 'query', schema: { type: 'number' } }],
      responses: {
        200: {
          description: 'Success',
          content: {
            'application/json': {
              example: {
                success: true,
                data: [
                  { ...leaveTypeExample, id: 1, name: 'Vacation', description: 'Personal Vacation', entitlement_key: 'yearlyEntitledVacationLeaves' },
                  leaveTypeExample,
                  { ...leaveTypeExample, id: 8, name: 'Paid Leave', description: 'Monthly paid leave', entitlement_key: 'monthlyEntitledPayedLeaves' },
                ],
              },
            },
          },
        },
      },
    },
  },
  '/api/catalogs/leave_types/{id}': {
    put: {
      tags: ['Catalogs'],
      summary: 'Update Leave Type',
      description:
        'Renaming is always allowed and does not affect existing requests (they are linked by id / key). ' +
        'Changing `effective_from` to a date that has already passed in the current cycle triggers that cycle\'s top-up on the next daily run. ' +
        'Setting `status` to INACTIVE stops top-ups for the key and new LEAVE requests for this type.',
      parameters: [idParam],
      requestBody: {
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                description: { type: 'string' },
                status: { type: 'string' },
                entitlement_key: { ...entitlementKeyProperty, example: 'monthlyEntitledPayedLeaves' },
                effective_from: { ...effectiveFromProperty, example: '2026-01-01' },
              },
            },
            examples: {
              rename: { summary: 'Rename (key unchanged, applied leave unaffected)', value: { name: 'Annual Leave (Full-time)' } },
              changeTopUpDate: { summary: 'Move the yearly top-up date to 1 April', value: { effective_from: '2026-04-01' } },
              deactivate: { summary: 'Deactivate (stops top-ups)', value: { status: 'INACTIVE' } },
            },
          },
        },
      },
      responses: {
        200: {
          description: 'Updated',
          content: {
            'application/json': {
              example: { success: true, data: { ...leaveTypeExample, name: 'Annual Leave (Full-time)' }, message: 'Leave type updated successfully' },
            },
          },
        },
        400: { description: 'Validation error (e.g. key not matching the pattern, invalid effective_from date)' },
        404: { description: 'Leave type not found' },
        409: {
          description: '`entitlement_key` change refused because requests already use this leave type, or the new name / key is already taken',
          content: {
            'application/json': {
              example: { error: 'entitlement_key cannot be changed: this leave type is already used by 3 leave/shift request(s). You can still change its name.' },
            },
          },
        },
      },
    },
    delete: {
      tags: ['Catalogs'],
      summary: 'Delete Leave Type',
      parameters: [idParam],
      responses: {
        200: { description: 'Deleted', content: { 'application/json': { example: { success: true, message: 'Leave type deleted successfully' } } } },
        404: { description: 'Leave type not found' },
        409: { description: 'Leave type is in use by staff requests and cannot be deleted; set `status: "INACTIVE"` instead' },
      },
    },
  },
  '/api/staff-requests': {
    post: {
      tags: ['StaffRequests'],
      summary: 'Create a Leave, Shift Preference or Swap Request',
      description:
        'Three kinds of request (see the request body examples, labelled **LEAVE**, **SHIFT PREFERENCE** and **SWAP**):\n\n' +
        '- **LEAVE**: time off. `leave_type_key` is required: the `entitlement_key` of a leave type from ' +
        '`/api/catalogs/leave_types` (e.g. `yearlyEntitledVacationLeaves`). The request is linked to the leave type itself, ' +
        'so renaming the leave type later does not change applied leave. ' +
        '`shift` is always stored as `"V"` (Vacation), so send `"V"` or leave it out. `pool_id` must be null or left out.\n' +
        '- **SHIFT PREFERENCE** (`request_category: "SHIFT"`, no `swap`): a preferred shift for the date range. `shift` is required and must be one of the ' +
        "`alias` of an ACTIVE shift in the organization's own Shift catalog (`GET /api/catalogs/shift`; the examples use the demo " +
        'catalog\'s `D`, `E`, `L`, `N`); nothing else is accepted. For time off use LEAVE. ' +
        '`leave_type_key` must not be sent. `pool_id` is optional. `start_date` must be the day after tomorrow (today in `APP_TIMEZONE`, e.g. Asia/Kolkata) or later. ' +
        '\n- **SWAP** (`request_category: "SHIFT"` + `swap`): ask a colleague to swap. `shift` = your own shift alias, ' +
        '`swap.target_staff_id` = the colleague, `swap.preferred_shift` = their shift alias you want. Needs the colleague to have a login, ' +
        'a supervisor and a hospital admin; no date limit, no entitlement used.\n\n' +
        'LEAVE and swaps are created as `PENDING` for review; `status` can be left out.\n\n' +
        '**Preferred shift (SHIFT without `swap`) is approved automatically**: if the date, shift and balance checks pass, it is ' +
        'saved as `APPROVED` and its days come off a `<yearly|monthly>Entitled[Name]PreferredShifts` key in `availableEntitlements` ' +
        '(the one named in `entitlement_key`, or the first held key with enough left, monthly before yearly), recorded in ' +
        '`metadata.entitlement_deduction` with `charged_on: "APPLY"`. No supervisor is needed. If any check fails, nothing is ' +
        'saved and no balance changes (400/409).\n\n' +
        'LEAVE balances are not checked or changed on create, only when the request is approved (see PUT).',
      requestBody: {
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                staff_id: { type: 'string', example: 'STAFF-NA-0001', description: 'Staff external id' },
                request_category: {
                  type: 'string',
                  enum: ['LEAVE', 'SHIFT'],
                  description: 'LEAVE = time off; SHIFT = preferred shift (or shift swap)',
                },
                leave_type_key: {
                  type: 'string',
                  pattern: '^(yearly|monthly)Entitled([A-Z][A-Za-z0-9]*)?Leaves$',
                  example: 'yearlyEntitledVacationLeaves',
                  description:
                    'LEAVE only (required): `entitlement_key` of an active leave type (`/api/catalogs/leave_types`). Not allowed for SHIFT.',
                },
                shift: {
                  type: 'string',
                  example: 'V',
                  description:
                    'LEAVE: always "V" (Vacation); may be left out. ' +
                    "SHIFT (required): the `alias` of an ACTIVE shift in the organization's Shift catalog (`GET /api/catalogs/shift`), " +
                    'Not a fixed list: each organization defines its own shifts. No other values (time off is a LEAVE request).',
                },
                entitlement_key: {
                  type: 'string',
                  pattern: '^(yearly|monthly)Entitled([A-Z][A-Za-z0-9]*)?PreferredShifts$',
                  example: 'monthlyEntitledPreferredShifts',
                  description:
                    'Preferred shift only (optional): which PreferredShifts key in the staff member\'s `availableEntitlements` to charge. ' +
                    'Must be one they hold (400 otherwise). Left out: the first held key with enough left, monthly keys before yearly. ' +
                    'Not allowed for LEAVE or swaps.',
                },
                pool_id: {
                  type: 'string',
                  nullable: true,
                  example: null,
                  description: 'SHIFT only (optional): pool external id, e.g. OR-NUR-0001. Must be null or left out for LEAVE.',
                },
                start_date: {
                  type: 'string',
                  format: 'date',
                  example: '2027-01-10',
                  description: 'Preferred shift: the day after tomorrow (today in `APP_TIMEZONE`, e.g. Asia/Kolkata) or later. LEAVE and swaps: any valid date.',
                },
                end_date: { type: 'string', format: 'date', example: '2027-01-12', description: 'On or after start_date; both days count' },
                status: {
                  type: 'string',
                  enum: ['PENDING'],
                  example: 'PENDING',
                  description: 'Optional; new requests are always PENDING.',
                },
                reason: { type: 'string', example: 'Family event' },
                metadata: { type: 'object' },
                swap: {
                  type: 'object',
                  description: 'SHIFT only (optional): request a shift swap with a colleague.',
                  properties: {
                    target_staff_id: { type: 'string', example: 'STAFF-NB-0002' },
                    preferred_shift: { type: 'string', example: 'N', description: 'The colleague\'s shift you want: an ACTIVE alias from the Shift catalog' },
                  },
                  required: ['target_staff_id', 'preferred_shift'],
                },
              },
              required: ['staff_id', 'request_category', 'start_date', 'end_date'],
            },
            examples: {
              leaveAnnual: {
                summary: 'LEAVE: annual leave, 5 days (deducted from yearlyEntitledLeaves when approved)',
                value: {
                  staff_id: 'STAFF-NA-0001',
                  request_category: 'LEAVE',
                  leave_type_key: 'yearlyEntitledLeaves',
                  shift: 'V',
                  start_date: '2027-03-01',
                  end_date: '2027-03-05',
                  reason: 'Family event',
                },
              },
              leaveMonthly: {
                summary: 'LEAVE: monthly paid leave, 2 days (monthlyEntitledPayedLeaves)',
                value: {
                  staff_id: 'STAFF-NA-0001',
                  request_category: 'LEAVE',
                  leave_type_key: 'monthlyEntitledPayedLeaves',
                  start_date: '2027-03-18',
                  end_date: '2027-03-19',
                  reason: 'Personal errands',
                },
              },
              leaveOneDay: {
                summary: 'LEAVE: casual leave for one day (start_date = end_date)',
                value: {
                  staff_id: 'STAFF-NA-0001',
                  request_category: 'LEAVE',
                  leave_type_key: 'yearlyEntitledCasualLeaves',
                  start_date: '2027-02-12',
                  end_date: '2027-02-12',
                  reason: 'Child\'s school event',
                },
              },
              shiftPreferenceEarly: {
                summary: 'SHIFT PREFERENCE: Early (E) for 3 days in one pool (auto-approved, 3 preferred shifts used)',
                value: {
                  staff_id: 'STAFF-NA-0001',
                  request_category: 'SHIFT',
                  shift: 'E',
                  pool_id: 'OR-NUR-0001',
                  start_date: '2027-02-01',
                  end_date: '2027-02-03',
                  reason: 'Prefer early shifts for childcare',
                },
              },
              shiftPreferenceNights: {
                summary: 'SHIFT PREFERENCE: Night (N) for 3 days in the trauma pool',
                value: {
                  staff_id: 'STAFF-0020',
                  request_category: 'SHIFT',
                  shift: 'N',
                  pool_id: 'TRA-SUR-0001',
                  start_date: '2027-01-10',
                  end_date: '2027-01-12',
                  reason: 'Prefer nights this week',
                },
              },
              shiftPreferenceOneDay: {
                summary: 'SHIFT PREFERENCE: Day (D) for one day, any pool (pool_id left out)',
                value: {
                  staff_id: 'STAFF-NA-0001',
                  request_category: 'SHIFT',
                  shift: 'D',
                  start_date: '2027-02-08',
                  end_date: '2027-02-08',
                  reason: 'Training in the evening',
                },
              },
              shiftPreferenceMonthlyKey: {
                summary: 'SHIFT PREFERENCE: Late (L), charged to the monthly balance (entitlement_key)',
                value: {
                  staff_id: 'STAFF-NA-0001',
                  request_category: 'SHIFT',
                  shift: 'L',
                  entitlement_key: 'monthlyEntitledPreferredShifts',
                  start_date: '2027-02-20',
                  end_date: '2027-02-21',
                  reason: 'Late shifts this weekend',
                },
              },
              swapOneDay: {
                summary: 'SWAP: give my Day (D) shift, take my colleague\'s Night (N), one day',
                value: {
                  staff_id: 'STAFF-NA-0001',
                  request_category: 'SHIFT',
                  shift: 'D',
                  start_date: '2027-01-15',
                  end_date: '2027-01-15',
                  reason: 'Appointment during the day',
                  swap: { target_staff_id: 'STAFF-NB-0002', preferred_shift: 'N' },
                },
              },
              swapInPool: {
                summary: 'SWAP: Early (E) for Late (L) with a colleague in the same pool, 2 days',
                value: {
                  staff_id: 'STAFF-NA-0001',
                  request_category: 'SHIFT',
                  shift: 'E',
                  pool_id: 'OR-NUR-0001',
                  start_date: '2027-01-20',
                  end_date: '2027-01-21',
                  reason: 'Course in the mornings',
                  swap: { target_staff_id: 'STAFF-NB-0002', preferred_shift: 'L' },
                },
              },
            },
          },
        },
      },
      responses: {
        201: {
          description:
            'Created. LEAVE and SWAP: `PENDING`, waiting for review. SHIFT PREFERENCE: `APPROVED` automatically with its days deducted. ' +
            staffRequestFieldNotes,
          content: {
            'application/json': {
              examples: {
                leave: {
                  summary: 'LEAVE: created, PENDING, sent to the supervisor (no balance change yet)',
                  value: { success: true, data: staffRequestExample, message: 'Staff request created successfully' },
                },
                shiftPreference: {
                  summary: 'SHIFT PREFERENCE: approved automatically, 3 days deducted (yearlyEntitledPreferredShifts 12 -> 9)',
                  value: {
                    success: true,
                    data: shiftRequestExample,
                    message: 'Preferred shift approved automatically; 3 day(s) taken from yearlyEntitledPreferredShifts',
                  },
                },
                swap: {
                  summary: 'SWAP: created, PENDING at stage SUPERVISOR (then a hospital admin)',
                  value: { success: true, data: swapRequestExample, message: 'Shift swap request sent to your supervisor' },
                },
              },
            },
          },
        },
        400: {
          description: 'Validation error. Nothing is saved.',
          content: {
            'application/json': {
              examples: {
                anyBadRange: { summary: 'Any: end_date before start_date', value: { error: 'start_date must be on or before end_date' } },
                anyBadDate: { summary: 'Any: not a real calendar date', value: { error: 'Valid calendar dates are required' } },
                leaveMissingKey: { summary: 'LEAVE: no leave_type_key', value: { error: 'leave_type_key is required for LEAVE requests' } },
                leaveUnknownKey: {
                  summary: 'LEAVE: leave_type_key matches no active leave type',
                  value: { error: 'leave_type_key must match the entitlement_key of an active leave type in this organization' },
                },
                leaveWithPool: { summary: 'LEAVE: pool_id sent', value: { error: 'pool_id must be null for LEAVE requests' } },
                leaveNoSupervisor: {
                  summary: 'LEAVE: no supervisor account to review it',
                  value: { error: 'No active supervisor account is linked, or the staff member is their own supervisor. Assign another active supervisor account.' },
                },
                shiftMissing: { summary: 'SHIFT PREFERENCE / SWAP: no shift', value: { error: 'shift is required for SHIFT requests' } },
                shiftNotInCatalog: {
                  summary: 'SHIFT PREFERENCE / SWAP: shift is not an ACTIVE Shift catalog alias',
                  value: { error: "shift must be one of the organization's shift aliases" },
                },
                shiftWithLeaveKey: { summary: 'SHIFT PREFERENCE / SWAP: leave_type_key sent', value: { error: 'leave_type_key is only valid for LEAVE requests' } },
                shiftBadPool: { summary: 'SHIFT PREFERENCE / SWAP: unknown pool_id', value: { error: 'pool_id must reference a resource pool in this organization' } },
                preferenceTooSoon: {
                  summary: 'SHIFT PREFERENCE: starts in the past, today or tomorrow',
                  value: { error: 'Preferred shifts cannot be requested for past days, today or tomorrow: start_date must be 2026-12-26 or later' },
                },
                preferenceNoKey: {
                  summary: 'SHIFT PREFERENCE: staff member holds no PreferredShifts key',
                  value: { error: 'This staff member has no preferred-shift entitlement: availableEntitlements has no <yearly|monthly>Entitled[Name]PreferredShifts key' },
                },
                preferenceKeyNotHeld: {
                  summary: 'SHIFT PREFERENCE: entitlement_key the staff member doesn\'t hold',
                  value: { error: "monthlyEntitledPreferredShifts is not in this staff member's availableEntitlements" },
                },
                swapBadColleague: {
                  summary: 'SWAP: target_staff_id not in this organization',
                  value: { error: 'swap.target_staff_id must reference a staff member in this organization' },
                },
                swapWithSelf: { summary: 'SWAP: with yourself', value: { error: 'Cannot request a shift swap with yourself' } },
                swapBadPreferredShift: {
                  summary: 'SWAP: preferred_shift is not an ACTIVE Shift catalog alias',
                  value: { error: "swap.preferred_shift must be one of the organization's shift aliases" },
                },
                swapColleagueNoLogin: {
                  summary: 'SWAP: colleague has no active login',
                  value: { error: 'The selected colleague has no active login account to receive the swap request' },
                },
                swapNoSupervisor: {
                  summary: 'SWAP: no supervisor to review it',
                  value: { error: 'No other active supervisor account is linked to review the swap. Assign an active supervisor.' },
                },
                swapNoAdmin: {
                  summary: 'SWAP: no hospital admin for the final approval',
                  value: { error: 'No active hospital admin account is available for final approval.' },
                },
                swapWithEntitlementKey: {
                  summary: 'SWAP: entitlement_key sent',
                  value: { error: 'entitlement_key is not used for shift swaps (swaps use no entitlement)' },
                },
              },
            },
          },
        },
        403: { description: 'Non-admins may only submit requests for their own staff profile (matched by email)' },
        409: {
          description: 'SHIFT PREFERENCE only: not enough left on the PreferredShifts key(s). Nothing is saved and no balance changes.',
          content: {
            'application/json': {
              examples: {
                preferenceNoneLeft: {
                  summary: 'SHIFT PREFERENCE: balance is 0',
                  value: { error: 'No preferred shifts left (monthlyEntitledPreferredShifts: 0, yearlyEntitledPreferredShifts: 0)' },
                },
                preferenceTooFew: {
                  summary: 'SHIFT PREFERENCE: fewer days left than requested',
                  value: { error: 'Not enough preferred shifts left: the request needs 3 day(s) but yearlyEntitledPreferredShifts has only 2' },
                },
              },
            },
          },
        },
      },
    },
    get: {
      tags: ['StaffRequests'],
      summary: 'List Leave, Shift Preference and Swap Requests',
      description:
        'Newest first, all three kinds together: tell them apart by `request_category` (`LEAVE` / `SHIFT`) and, for swaps, ' +
        '`metadata.swap: true`. Admins see every request in the organization; other users see their own requests plus the ones they ' +
        'review (and, for swaps, the colleague involved). Common uses:\n\n' +
        '- My requests: `?staffId=STAFF-NA-0001`\n' +
        '- My open requests: `?staffId=STAFF-NA-0001&status=PENDING` (leave and swaps only; a shift preference is never pending)\n' +
        '- My review queue: `?status=PENDING`, then keep rows with `can_review: true`\n' +
        '- Approved history: `?status=APPROVED`',
      parameters: [
        { name: 'orgId', in: 'query', schema: { type: 'number' }, description: 'Organization (admins of several orgs); defaults to the caller\'s' },
        { name: 'staffId', in: 'query', schema: { type: 'string' }, example: 'STAFF-NA-0001', description: 'Only this staff member\'s requests (external staff id)' },
        { name: 'status', in: 'query', schema: { type: 'string', enum: ['PENDING', 'APPROVED', 'REJECTED'] }, description: 'Only requests in this status' },
      ],
      responses: {
        200: {
          description: 'Requests the caller may see (own, team, or review queue). ' + staffRequestFieldNotes,
          content: {
            'application/json': {
              examples: {
                myRequests: {
                  summary: 'My requests (?staffId=STAFF-NA-0001): one LEAVE, one SHIFT PREFERENCE, one SWAP',
                  value: { success: true, data: [swapRequestExample, shiftRequestExample, staffRequestExample] },
                },
                reviewQueue: {
                  summary: 'Supervisor review queue (?status=PENDING): LEAVE and SWAP to decide (can_review: true)',
                  value: {
                    success: true,
                    data: [
                      { ...swapRequestExample, can_review: true },
                      { ...staffRequestExample, can_review: true },
                    ],
                  },
                },
                adminQueue: {
                  summary: 'Hospital admin queue (?status=PENDING): SWAP at stage ADMIN for final approval',
                  value: { success: true, data: [{ ...swapAtAdminExample, can_review: true }] },
                },
                approvedHistory: {
                  summary: 'Approved history (?status=APPROVED): LEAVE, SHIFT PREFERENCE and SWAP',
                  value: { success: true, data: [swapApprovedExample, shiftRequestExample, approvedLeaveExample] },
                },
              },
            },
          },
        },
      },
    },
  },
  '/api/staff-requests/team': {
    get: {
      tags: ['StaffRequests'],
      summary: 'Get My Supervised Team',
      description:
        'Staff whose `supervisor` resolves to the caller\'s account (their requests come to the caller for review), ' +
        'plus `own_staff`: the staff profiles matching the caller\'s email (the profiles the caller may submit requests for). ' +
        'Use it to fill a "request for" picker or a supervisor\'s team view.',
      responses: {
        200: {
          description: 'Success',
          content: {
            'application/json': {
              example: {
                success: true,
                data: {
                  staff: [{ id: 42, staff_id: 'STAFF-NB-0002', name: 'Nurse Ben Okafor', supervisor: 'STAFF-CN-0003' }],
                  own_staff: [{ id: 17, staff_id: 'STAFF-CN-0003', name: 'Charge Nurse Dana Ruiz', supervisor: 'Hospital Admin' }],
                },
              },
            },
          },
        },
        400: { description: 'Organization context is required' },
      },
    },
  },
  '/api/staff-requests/swap-feasibility': {
    post: {
      tags: ['StaffRequests'],
      summary: 'Check Which Colleagues Could Take a Shift Swap (before requesting it)',
      description: [
        'Call this **before** submitting a swap request. It asks the roster solver which colleagues could swap with the requester on that date, and what rules each option would break.',
        '',
        '**What the server does:**',
        "1. Builds the roster payload for the requester's group only: their pools' department + ward group, merged with any group that shares staff (the same grouping as a roster run). The group is built even if it has fewer than 2 dynamic-contract staff.",
        '2. The window is the unbroken run of **already-rostered** days around the swap date, never before today (in `APP_TIMEZONE`): the solver needs a planned day for every staff member on every day it is sent. E.g. if only January is rostered, a check made on 30 Dec for 18 Jan sends 1–31 Jan. `assigned_schedules` = the planned roster, `previous_schedules` = attendance history.',
        '3. Adds `swap_requests: [staff_id, date, shift]` and sends the payload (raw, not wrapped in `{data, config}`) to the solver\'s swap-scoring WebSocket, `WEBSOCKET_URL_ROSTER_SWAP` (e.g. `ws://127.0.0.1:8000/roster/swapping_score`).',
        '4. Waits for the solver (default 120 s, `SWAP_FEASIBILITY_TIMEOUT_MS`) and returns its result.',
        '',
        '**Who can call it:** admins for anyone; other users only for their own staff profile. Nothing is saved.',
        '',
        '**Response:**',
        '- `feasibility`: the solver result exactly as returned: `{candidate_staff_id: {candidate_staff_id: {rule: [is_hard, weight]}, requester_staff_id: {rule: [is_hard, weight]}}}`. A rule listed with `true` is a hard rule the swap would break; `false` is a soft rule.',
        '- `candidates`: the same, as a list: `feasible` = no hard rule broken for either person, `soft_penalty` = sum of soft weights. Feasible first, then lowest penalty.',
        '- `current_assignment`: the requester\'s planned pool and shift that day; `group_pools`: the pools in the payload; `swap_request`: what was sent.',
        '',
        'The solver only proposes colleagues who are planned on the wanted `shift` in the **same pool** that day.',
      ].join('\n'),
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              required: ['staff_id', 'date', 'shift'],
              additionalProperties: false,
              properties: {
                staff_id: { type: 'string', example: 'STAFF-0001', description: 'The requester (external staff id).' },
                date: { type: 'string', format: 'date', example: '2027-01-10', description: 'The day to swap: today or later, and the requester must have a planned working shift that day.' },
                shift: { type: 'string', example: 'N', description: "The shift the requester wants instead: an ACTIVE alias from the organization's Shift catalog (`GET /api/catalogs/shift`)." },
              },
            },
            examples: {
              wantNight: { summary: 'SWAP: I am on Day (D) on 10 Jan and want Night (N)', value: { staff_id: 'STAFF-0001', date: '2027-01-10', shift: 'N' } },
            },
          },
        },
      },
      responses: {
        200: {
          description: 'The solver answered',
          content: {
            'application/json': {
              example: {
                success: true,
                data: {
                  swap_request: ['STAFF-0001', '2027-01-10', 'N'],
                  current_assignment: { pool: 'TRA-SUR-0001', shift: 'D' },
                  group_pools: ['TRA-SUR-0001', 'SUR-0011', 'OPE-THE-0008', 'CHA-NUR-0005'],
                  candidates: [
                    { staff_id: 'STAFF-0006', feasible: true, soft_penalty: 14,
                      candidate: { hard_violations: [], soft_violations: [] },
                      requester: { hard_violations: [], soft_violations: [{ name: 'late_followed_day', weight: 14 }] } },
                    { staff_id: 'STAFF-0106', feasible: false, soft_penalty: 0,
                      candidate: { hard_violations: [{ name: 'night_followed_day', weight: 35 }], soft_violations: [] },
                      requester: { hard_violations: [], soft_violations: [] } },
                  ],
                  feasibility: {
                    'STAFF-0006': { 'STAFF-0006': {}, 'STAFF-0001': { late_followed_day: [false, 14] } },
                    'STAFF-0106': { 'STAFF-0106': { night_followed_day: [true, 35] }, 'STAFF-0001': {} },
                  },
                },
              },
            },
          },
        },
        400: {
          description: 'Invalid input',
          content: { 'application/json': { examples: {
            badShift: { summary: 'shift not in the catalog', value: { error: "shift must be one of the organization's shift aliases: D, E, L, N" } },
            pastDate: { summary: 'date in the past', value: { error: 'date must be today or later (2026-12-28 in Asia/Kolkata)' } },
            extraField: { summary: 'unknown field', value: { error: "body: Unrecognized key(s) in object: 'pool_id'" } },
          } } },
        },
        403: { description: 'Not your staff profile', content: { 'application/json': { example: { error: 'You may only check swaps for your own staff profile' } } } },
        404: { description: 'Unknown staff_id', content: { 'application/json': { example: { error: 'staff_id must reference a staff member in this organization' } } } },
        409: {
          description: 'Nothing to swap',
          content: { 'application/json': { examples: {
            noRoster: { summary: 'no planned roster that day', value: { error: 'There is no planned roster for STAFF-0001 on 2027-01-10 yet, so there is nothing to swap' } },
            notWorking: { summary: 'requester is off that day', value: { error: 'STAFF-0001 is not working on 2027-01-10 (O); a swap needs a rostered working shift', current_assignment: { pool: 'DayOff', shift: 'O' } } },
            sameShift: { summary: 'already on that shift', value: { error: 'STAFF-0001 is already on shift N on 2027-01-10', current_assignment: { pool: 'TRA-SUR-0001', shift: 'N' } } },
            noPool: { summary: 'requester has no pool', value: { error: 'This staff member is not assigned to any pool, so there is no roster group to swap within' } },
            roleMismatch: { summary: "requester lacks every pool's role", value: { error: "STAFF-0001 cannot be rostered: none of their pools' roles (TRA-SUR-0001: Senior Surgeon) is in their roles (Senior Staff Nurse, Charge Nurse, Preceptor)" } },
          } } },
        },
        502: { description: 'The solver failed or could not be reached', content: { 'application/json': { example: { error: 'Solver error: 1 validation error for RawPayload ...' } } } },
        503: { description: 'Not configured', content: { 'application/json': { example: { error: 'Swap feasibility is not configured: set WEBSOCKET_URL_ROSTER_SWAP' } } } },
        504: { description: 'The solver did not answer in time', content: { 'application/json': { example: { error: 'The solver did not answer within 120s' } } } },
      },
    },
  },
  '/api/staff-requests/{id}': {
    get: {
      tags: ['StaffRequests'],
      summary: 'Get One Leave, Shift Preference or Swap Request',
      description: 'Visible to the requester, its reviewers and admins (and, for swaps, the colleague). ' + staffRequestFieldNotes,
      parameters: [requestIdParam],
      responses: {
        200: {
          description: 'Success',
          content: {
            'application/json': {
              examples: {
                leavePending: { summary: 'LEAVE: waiting for the supervisor', value: { success: true, data: staffRequestExample } },
                leaveApproved: { summary: 'LEAVE: approved, 5 days deducted', value: { success: true, data: approvedLeaveExample } },
                leaveRejected: { summary: 'LEAVE: rejected, balances unchanged', value: { success: true, data: rejectedLeaveExample } },
                shiftPreference: { summary: 'SHIFT PREFERENCE: approved automatically, 3 days deducted', value: { success: true, data: shiftRequestExample } },
                swapAtSupervisor: { summary: 'SWAP: waiting for the supervisor (stage SUPERVISOR)', value: { success: true, data: swapRequestExample } },
                swapAtAdmin: { summary: 'SWAP: supervisor approved, waiting for an admin (stage ADMIN)', value: { success: true, data: swapAtAdminExample } },
                swapApproved: { summary: 'SWAP: approved by the admin', value: { success: true, data: swapApprovedExample } },
                swapRejected: { summary: 'SWAP: declined by the supervisor', value: { success: true, data: swapRejectedExample } },
              },
            },
          },
        },
        400: { description: 'Invalid request id: must be a UUID' },
        403: { description: 'Insufficient permissions' },
        404: { description: 'Leave/shift request not found' },
      },
    },
    put: {
      tags: ['StaffRequests'],
      summary: 'Approve or Reject a Leave or Swap Request',
      description:
        'Review decision only: the body must be exactly `{ "status": "APPROVED" | "REJECTED" }` (no other fields). ' +
        'A request can be decided once (409 afterwards).\n\n' +
        '- **LEAVE**: the assigned supervisor decides in one step. Approval deducts the inclusive day count from the leave type\'s ' +
        '`entitlement_key` in `availableEntitlements` (too little → 409, nothing changes; key not held → approved without a deduction). ' +
        'Rejection changes no balance.\n' +
        '- **SWAP**: two steps. The supervisor\'s approval forwards it to a hospital admin (still `PENDING`, `stage: "ADMIN"`); the ' +
        'admin\'s approval is final and swaps the two staff members directly in the stored roster, with no solver re-run: on each swap ' +
        'date the requester takes the colleague\'s pool and shift and the colleague takes theirs, in `employee_centric`, `pool_centric` and ' +
        '`date_centric`, in the same transaction as the approval. The result is in `metadata.roster_swap` ' +
        '(`applied_dates`, plus `not_rostered_dates` for months with no roster yet, applied when that month is rostered). ' +
        'If the roster on a swap date doesn\'t show the requester on `shift` and the colleague on `swap.preferred_shift`, or a rostering ' +
        'run is in progress, approval is refused with 409 and the swap stays PENDING. Either reviewer can reject. Swaps use no entitlement.\n' +
        '- **SHIFT PREFERENCE**: nothing to review, it was approved automatically when created; PUT returns 409.\n\n' +
        'LEAVE outcome in `metadata.entitlement_deduction`:\n\n' +
        '- `{ applied: true, key, days, before, after }`: deducted\n' +
        '- `{ applied: false, key, days, reason: "not-tracked" }`: the staff member has no such key; approved without deduction\n\n' +
        'If the deduction brings the key to 0 and the staff member\'s current contract doesn\'t have that key, the key is removed from ' +
        '`availableEntitlements`. (A shift preference still pending from before auto-approval is deducted here from its PreferredShifts key.)',
      parameters: [requestIdParam],
      requestBody: {
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                status: { type: 'string', enum: ['APPROVED', 'REJECTED'], example: 'APPROVED' },
              },
              required: ['status'],
              additionalProperties: false,
            },
            examples: {
              approve: { summary: 'Approve (LEAVE: final; SWAP: supervisor forwards / admin finalizes)', value: { status: 'APPROVED' } },
              reject: { summary: 'Reject (LEAVE or SWAP, at either stage)', value: { status: 'REJECTED' } },
            },
          },
        },
      },
      responses: {
        200: {
          description: 'Decision saved. ' + staffRequestFieldNotes,
          content: {
            'application/json': {
              examples: {
                leaveApproved: {
                  summary: 'LEAVE approved: 5 days taken from yearlyEntitledLeaves (25 -> 20)',
                  value: { success: true, data: approvedLeaveExample, message: 'Request decision saved' },
                },
                leaveApprovedNotTracked: {
                  summary: 'LEAVE approved, staff has no such key: no deduction',
                  value: {
                    success: true,
                    data: {
                      ...approvedLeaveExample,
                      leave_type_key: 'yearlyEntitledVacationLeaves',
                      leave_type_name: 'Vacation',
                      metadata: {
                        ...reviewedMetadata,
                        entitlement_deduction: { applied: false, key: 'yearlyEntitledVacationLeaves', days: 5, reason: 'not-tracked' },
                      },
                    },
                    message: 'Request decision saved',
                  },
                },
                leaveRejected: {
                  summary: 'LEAVE rejected: balances unchanged',
                  value: { success: true, data: rejectedLeaveExample, message: 'Request decision saved' },
                },
                swapForwarded: {
                  summary: 'SWAP approved by the supervisor: forwarded to a hospital admin (still PENDING)',
                  value: { success: true, data: swapAtAdminExample, message: 'Forwarded to hospital admin for final approval' },
                },
                swapApproved: {
                  summary: 'SWAP approved by the admin: the two staff swapped in the stored roster (no re-run)',
                  value: { success: true, data: swapApprovedExample, message: 'Swap approved; shifts swapped in the roster' },
                },
                swapRejected: {
                  summary: 'SWAP declined (supervisor or admin)',
                  value: { success: true, data: swapRejectedExample, message: 'Swap request declined' },
                },
              },
            },
          },
        },
        400: {
          description: 'Bad body, or a SWAP that can\'t be finalized',
          content: {
            'application/json': {
              examples: {
                anyBadBody: { summary: 'Any: body is not exactly { status }', value: { error: 'Unrecognized key(s) in object: \'reason\'' } },
                swapNoAdmin: {
                  summary: 'SWAP (supervisor step): no hospital admin to forward to',
                  value: { error: 'No active hospital admin account is available for final approval.' },
                },
                swapColleagueGone: {
                  summary: 'SWAP (admin step): a participant left the organization',
                  value: { error: 'Both swap participants must still belong to this organization.' },
                },
              },
            },
          },
        },
        403: {
          description: 'Caller may not decide this request now',
          content: {
            'application/json': {
              examples: {
                leaveNotReviewer: {
                  summary: 'LEAVE: not the assigned supervisor',
                  value: { error: 'Only the assigned supervisor may review this request; staff cannot approve their own leave' },
                },
                swapNotSupervisor: { summary: 'SWAP at stage SUPERVISOR: not the supervisor', value: { error: 'Only the assigned supervisor may review this swap' } },
                swapNotAdmin: { summary: 'SWAP at stage ADMIN: not a hospital admin', value: { error: 'Only a hospital admin may finalize this swap' } },
              },
            },
          },
        },
        404: { description: 'Not found' },
        409: {
          description: 'Already decided, (LEAVE) not enough balance, or (SWAP) the roster doesn\'t match / a rostering run is in progress. Nothing is changed.',
          content: {
            'application/json': {
              examples: {
                leaveInsufficientBalance: {
                  summary: 'LEAVE: not enough days left',
                  value: { error: 'Not enough yearlyEntitledLeaves left to approve: the request needs 5 day(s) but only 3 remain.' },
                },
                swapRosterMismatch: {
                  summary: 'SWAP (admin step): the roster no longer shows the two staff on the swapped shifts',
                  value: {
                    error:
                      'The roster no longer matches this swap (STAFF-NA-0001 on D, STAFF-NB-0002 on N): ' +
                      '2027-01-15: STAFF-NA-0001 D (OR-NUR-0001), STAFF-NB-0002 O',
                    mismatches: [
                      { date: '2027-01-15', requester: { pool: 'OR-NUR-0001', shift: 'D' }, colleague: { pool: null, shift: 'O' } },
                    ],
                  },
                },
                swapRosteringRunning: {
                  summary: 'SWAP (admin step): a rostering run is in progress',
                  value: { error: 'A rostering run is in progress; approve the swap again once it has finished.' },
                },
                alreadyReviewed: {
                  summary: 'Any decided request, including every SHIFT PREFERENCE (approved on creation)',
                  value: { error: 'This request has already been reviewed' },
                },
              },
            },
          },
        },
      },
    },
    delete: {
      tags: ['StaffRequests'],
      summary: 'Withdraw a Pending Leave or Swap Request',
      description:
        'Only the requester can withdraw, and only while the request is PENDING:\n\n' +
        '- **LEAVE**: while waiting for the supervisor.\n' +
        '- **SWAP**: while at stage SUPERVISOR or ADMIN.\n' +
        '- **SHIFT PREFERENCE**: never pending (approved on creation), so it can\'t be withdrawn (409).\n\n' +
        'Balances are not affected.',
      parameters: [requestIdParam],
      responses: {
        204: { description: 'Withdrawn (LEAVE or SWAP that was still PENDING)' },
        403: {
          description: 'Not the requester',
          content: { 'application/json': { example: { error: 'Only the requester may withdraw a pending request' } } },
        },
        404: { description: 'Not found' },
        409: {
          description: 'Already decided: approved/rejected LEAVE or SWAP, or any SHIFT PREFERENCE',
          content: { 'application/json': { example: { error: 'Reviewed requests cannot be withdrawn' } } },
        },
      },
    },
  },
};
