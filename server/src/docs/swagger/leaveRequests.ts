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

/** A request as every staff-request endpoint returns it (formatStaffRequest). */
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
  start_date: '2026-07-01',
  end_date: '2026-07-05',
  status: 'PENDING',
  reason: 'Family event',
  requested_by: 11,
  updated_by: null,
  pool_id: null,
  metadata: { pool_id: null, requested_by: 11, supervisor_user_ids: [24] },
  created_at: '2026-06-20T08:00:00.000Z',
  updated_at: '2026-06-20T08:00:00.000Z',
};

const reviewedMetadata = {
  pool_id: null,
  requested_by: 11,
  supervisor_user_ids: [24],
  updated_by: 24,
  reviewed_at: '2026-06-21T09:30:00.000Z',
};

const approvedLeaveExample = {
  ...staffRequestExample,
  status: 'APPROVED',
  updated_by: 24,
  metadata: {
    ...reviewedMetadata,
    entitlement_deduction: { applied: true, key: 'yearlyEntitledLeaves', days: 5, before: 25, after: 20 },
  },
  updated_at: '2026-06-21T09:30:00.000Z',
};

const staffRequestFieldNotes =
  '`leave_type_key` is the leave type\'s `entitlement_key` (stable); `leave_type_name` is its *current* display name. ' +
  '`can_review` is true when the caller may approve/reject this request now. ' +
  'Approved non-swap requests carry `metadata.entitlement_deduction` (see PUT).';

const idParam: OpenAPIV3.ParameterObject = { name: 'id', in: 'path', required: true, schema: { type: 'number' } };
const requestIdParam: OpenAPIV3.ParameterObject = {
  name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' },
  example: '5b1e9c2a-4f3d-4a8e-9d17-0c6f2a8b3e41', description: 'Staff request id (UUID)',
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
      summary: 'Create Leave or Preferred-Shift Request',
      description:
        'Two kinds of request, chosen by `request_category`:\n\n' +
        '- **LEAVE**: time off. `leave_type_key` is required: the `entitlement_key` of a leave type from ' +
        '`/api/catalogs/leave_types` (e.g. `yearlyEntitledVacationLeaves`). The request is linked to the leave type itself, ' +
        'so renaming the leave type later does not change applied leave. ' +
        '`shift` is always stored as `"V"` (Vacation), so send `"V"` or leave it out. `pool_id` must be null or left out.\n' +
        '- **SHIFT**: a preferred shift for the date range. `shift` is required and must be one of the ' +
        "organization's shift aliases (`/api/catalogs/shift`, e.g. `D`, `E`, `L`, `N`) or `O` (off). " +
        '`leave_type_key` must not be sent. `pool_id` is optional. Add `swap` to ask a colleague to swap shifts.\n\n' +
        'New requests are always created as `PENDING`; `status` can be left out. Balances are not checked or changed on ' +
        'create, only when the request is approved (see PUT).',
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
                    "SHIFT (required): preferred shift alias from the organization's shift catalog, or \"O\" for off.",
                },
                pool_id: {
                  type: 'string',
                  nullable: true,
                  example: null,
                  description: 'SHIFT only (optional): pool external id, e.g. OR-NUR-0001. Must be null or left out for LEAVE.',
                },
                start_date: { type: 'string', format: 'date', example: '2026-07-01' },
                end_date: { type: 'string', format: 'date', example: '2026-07-05', description: 'On or after start_date; both days count' },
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
                    preferred_shift: { type: 'string', example: 'N', description: 'Shift alias you want from the colleague, or "O"' },
                  },
                  required: ['target_staff_id', 'preferred_shift'],
                },
              },
              required: ['staff_id', 'request_category', 'start_date', 'end_date'],
            },
            examples: {
              leave: {
                summary: 'LEAVE: vacation / leave request',
                value: {
                  staff_id: 'STAFF-NA-0001',
                  request_category: 'LEAVE',
                  leave_type_key: 'yearlyEntitledVacationLeaves',
                  shift: 'V',
                  start_date: '2026-07-01',
                  end_date: '2026-07-05',
                  reason: 'Family event',
                },
              },
              monthlyLeave: {
                summary: 'LEAVE: monthly paid leave (deducted from monthlyEntitledPayedLeaves on approval)',
                value: {
                  staff_id: 'STAFF-NA-0001',
                  request_category: 'LEAVE',
                  leave_type_key: 'monthlyEntitledPayedLeaves',
                  start_date: '2026-07-20',
                  end_date: '2026-07-21',
                  reason: 'Personal errands',
                },
              },
              preferredShift: {
                summary: 'SHIFT: preferred shift request',
                value: {
                  staff_id: 'STAFF-NA-0001',
                  request_category: 'SHIFT',
                  shift: 'E',
                  pool_id: 'OR-NUR-0001',
                  start_date: '2026-07-10',
                  end_date: '2026-07-12',
                  reason: 'Prefer early shifts for childcare',
                },
              },
              shiftSwap: {
                summary: 'SHIFT: swap shifts with a colleague',
                value: {
                  staff_id: 'STAFF-NA-0001',
                  request_category: 'SHIFT',
                  shift: 'D',
                  start_date: '2026-07-15',
                  end_date: '2026-07-15',
                  reason: 'Appointment during the day',
                  swap: { target_staff_id: 'STAFF-NB-0002', preferred_shift: 'N' },
                },
              },
            },
          },
        },
      },
      responses: {
        201: {
          description: 'Created (always PENDING). ' + staffRequestFieldNotes,
          content: {
            'application/json': {
              example: { success: true, data: staffRequestExample, message: 'Staff request created successfully' },
            },
          },
        },
        400: {
          description: 'Validation error or bad request',
          content: {
            'application/json': {
              examples: {
                missingKey: { value: { error: 'leave_type_key is required for LEAVE requests' } },
                badShift: { value: { error: "shift must be one of the organization's shift aliases" } },
                badRange: { value: { error: 'start_date must be on or before end_date' } },
              },
            },
          },
        },
        403: { description: 'Insufficient permissions or missing organization context' },
      },
    },
    get: {
      tags: ['StaffRequests'],
      summary: 'Get Leave/Shift Requests',
      parameters: [
        { name: 'orgId', in: 'query', schema: { type: 'number' } },
        { name: 'staffId', in: 'query', schema: { type: 'string' } },
        { name: 'status', in: 'query', schema: { type: 'string', enum: ['PENDING', 'APPROVED', 'REJECTED'] } },
      ],
      responses: {
        200: {
          description: 'Requests the caller may see (own, team, or review queue). ' + staffRequestFieldNotes,
          content: {
            'application/json': {
              example: {
                success: true,
                data: [
                  staffRequestExample,
                  {
                    ...staffRequestExample,
                    id: 'd04a7e63-91b2-4c5f-8a3e-7f19b6c2d580',
                    request_category: 'SHIFT',
                    leave_type_key: null,
                    leave_type_name: null,
                    shift: 'E',
                    pool_id: 'OR-NUR-0001',
                    start_date: '2026-07-10',
                    end_date: '2026-07-12',
                    status: 'APPROVED',
                    reason: 'Prefer early shifts for childcare',
                    updated_by: 24,
                    metadata: {
                      ...reviewedMetadata,
                      pool_id: 'OR-NUR-0001',
                      entitlement_deduction: { applied: true, key: 'yearlyEntitledPreferredShifts', days: 3, before: 12, after: 9 },
                    },
                  },
                ],
              },
            },
          },
        },
      },
    },
  },
  '/api/staff-requests/{id}': {
    get: {
      tags: ['StaffRequests'],
      summary: 'Get Leave/Shift Request By ID',
      description: 'Visible to the requester, its reviewers and admins. ' + staffRequestFieldNotes,
      parameters: [requestIdParam],
      responses: {
        200: { description: 'Success', content: { 'application/json': { example: { success: true, data: approvedLeaveExample } } } },
        403: { description: 'Insufficient permissions' },
        404: { description: 'Leave/shift request not found' },
      },
    },
    put: {
      tags: ['StaffRequests'],
      summary: 'Approve or Reject a Leave/Shift Request',
      description:
        'Review decision only: the body must be exactly `{ "status": "APPROVED" | "REJECTED" }` (no other fields). ' +
        "Only the request's assigned supervisor may decide; a request can be decided once (409 afterwards). " +
        'Shift swaps go through two stages: supervisor approval forwards to a hospital admin, whose approval finalizes the swap.\n\n' +
        '**Approval deducts from the staff member\'s `availableEntitlements`**, counting every calendar day from start to end inclusive: ' +
        'LEAVE uses the leave type\'s `entitlement_key`, and a preferred-shift (SHIFT, non-swap) request uses `yearlyEntitledPreferredShifts` ' +
        '(or the legacy static-contract key `preferredShiftsPerYear`). ' +
        'Swaps deduct nothing. If the balance is too low, approval is refused with 409 and nothing changes. If the staff member has no ' +
        'such key, the request is approved without a deduction. The outcome is stored in `metadata.entitlement_deduction`:\n\n' +
        '- `{ applied: true, key, days, before, after }`: deducted\n' +
        '- `{ applied: false, key, days, reason: "not-tracked" }`: the staff member has no such key; approved without deduction\n' +
        '- `{ applied: false, key: null, days, reason: "not-applicable" }`: shift swap\n\n' +
        'If the deduction brings the key to 0 and the staff member\'s current contract doesn\'t have that key, the key is removed from ' +
        '`availableEntitlements`. Rejecting never changes balances.',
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
              approve: { value: { status: 'APPROVED' } },
              reject: { value: { status: 'REJECTED' } },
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
                approvedWithDeduction: {
                  summary: 'LEAVE approved: 5 days taken from yearlyEntitledLeaves (25 -> 20)',
                  value: { success: true, data: approvedLeaveExample, message: 'Request decision saved' },
                },
                approvedNotTracked: {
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
                rejected: {
                  summary: 'Rejected: balances unchanged',
                  value: {
                    success: true,
                    data: { ...staffRequestExample, status: 'REJECTED', updated_by: 24, metadata: reviewedMetadata },
                    message: 'Request decision saved',
                  },
                },
              },
            },
          },
        },
        400: { description: 'Validation error or bad request' },
        403: { description: 'Not the assigned reviewer' },
        404: { description: 'Not found' },
        409: {
          description: 'Request has already been reviewed, or not enough entitlement balance left to approve (nothing is changed)',
          content: {
            'application/json': {
              examples: {
                insufficientBalance: {
                  value: { error: 'Not enough yearlyEntitledLeaves left to approve: the request needs 5 day(s) but only 3 remain.' },
                },
                alreadyReviewed: { value: { error: 'This request has already been reviewed' } },
              },
            },
          },
        },
      },
    },
    delete: {
      tags: ['StaffRequests'],
      summary: 'Withdraw a Pending Leave/Shift Request',
      description: 'Only the requester can withdraw, and only while the request is PENDING. Balances are not affected.',
      parameters: [requestIdParam],
      responses: {
        204: { description: 'Withdrawn' },
        403: { description: 'Only the requester may withdraw a pending request' },
        404: { description: 'Not found' },
        409: { description: 'Reviewed requests cannot be withdrawn' },
      },
    },
  },
};
