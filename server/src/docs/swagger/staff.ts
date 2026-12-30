const availableEntitlementsNote =
  'The response includes `availableEntitlements`: copied by the server from the contract\'s `configuration.annualEntitlements` ' +
  'when the staff member is created, with yearly keys pro-rated for the months left until their next yearly top-up ' +
  '(value × months / 12, rounded; e.g. joining in August with 20 yearly leaves and a 1 January top-up gets round(20 × 5/12) = 8). ' +
  'When `contract_id` changes and the old contract was held for **fewer than 364 days** (since `contract_assigned_at`), ' +
  'each yearly key of the old contract first gives back the part not yet earned, round(old value × months left in the cycle / 12), ' +
  'floored at 0 (10/year held 6 months with 2 used: 8 - 5 = 3), and the new contract\'s yearly values are then added pro-rated ' +
  'the same way. If the old contract was held **364 days or more**, nothing is given back and the new yearly values are added in full ' +
  '(12 + 10 = 22). Either way, monthly keys are not added at the change (the new monthly value starts at the next top-up), and ' +
  'keys the new contract doesn\'t have keep their balance. `contract_assigned_at` is then set to now. ' +
  'Afterwards the balance grows by the contract value at every top-up, only for keys present in both the current contract and ' +
  '`availableEntitlements` (monthly keys on the leave type\'s `effective_from` day, ' +
  'from at least 28 days after joining; yearly keys on its day+month) and shrinks when a leave / preferred-shift request is approved. ' +
  'A key whose balance reaches 0 and that the current contract doesn\'t have is removed. ' +
  'Staff whose contract is not found get `{}`. It cannot be set in the request.';

/** A staff member as the API returns it (seeded STAFF-NA-0001). */
const staffExample = {
  id: 1,
  organization_id: 1,
  staff_id: 'STAFF-NA-0001',
  name: 'Nurse Ava Chen',
  address: null,
  phone: null,
  email: 'ava.chen@hospital.test',
  profile_picture: null,
  department_id: 1,
  department: 'Surgery',
  ward_id: 2,
  ward: 'General Ward',
  designation: 'Charge Nurse',
  contract_id: 'DYN-0001',
  contract_assigned_at: '2026-09-27T16:44:03.047Z',
  supervisor: 'Hospital Admin',
  skills: ['OR Nurse'],
  certifications: [],
  roles: ['OR Nurse'],
  role_distribution: { 'OR Nurse': 1 },
  weekly_template: {},
  pool_assignments: [{ pool_id: 'OR-NUR-0001', pool_name: 'OR Nursing Pool' }],
  competency_score: 8,
  min_assignment: 1,
  max_assignment: 3,
  availableEntitlements: {
    yearlyEntitledLeaves: 25,
    yearlyEntitledCMLeaves: 10,
    monthlyEntitledPayedLeaves: 2,
    yearlyEntitledCasualLeaves: 12,
    yearlyEntitledPreferredShifts: 12,
  },
  created_at: '2026-09-27T16:44:03.047Z',
  updated_at: '2026-09-27T16:44:03.047Z',
};

const availableEntitlementsSchema = {
  type: 'object',
  readOnly: true,
  additionalProperties: { type: 'number' },
  example: {
    yearlyEntitledLeaves: 25,
    yearlyEntitledCMLeaves: 10,
    monthlyEntitledPayedLeaves: 2,
    yearlyEntitledCasualLeaves: 12,
    yearlyEntitledPreferredShifts: 12,
  },
};

export const staffDocs = {
  '/api/staff': {
    post: {
      tags: ['Staff'],
      summary: 'Create Staff Member',
      description: availableEntitlementsNote,
      requestBody: {
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                organization_id: { type: 'number' },
                personal_details: {
                  type: 'object',
                  properties: {
                    name: { type: 'string' },
                    address: { type: 'string' },
                    phone: { type: 'string' },
                    email: { type: 'string' },
                    profile_picture: { type: 'string' },
                  },
                  required: ['name'],
                },
                professional_primary_details: {
                  type: 'object',
                  properties: {
                    department_id: {
                      type: 'number',
                      nullable: true,
                      description: 'Optional. Sets `department` to that department\'s name. Send null on update to remove the department.',
                    },
                    ward_id: {
                      type: 'number',
                      nullable: true,
                      example: 2,
                      description:
                        'Optional ward from `/api/catalogs/wards` (must belong to the same organization, else 400). Sets `ward` to that ward\'s name. ' +
                        'Send null on update to remove the ward. A staff member can have a ward, a department, both or neither.',
                    },
                    designation: { type: 'string' },
                    contract_id: {
                      type: 'string',
                      example: 'DYN-0001',
                      description: "Contract code; its annualEntitlements are copied into the staff member's availableEntitlements",
                    },
                    supervisor: { type: 'string' },
                  },
                },
                professional_secondary_details: {
                  type: 'object',
                  properties: {
                    skills: { type: 'array', items: { type: 'string' } },
                    certifications: { type: 'array', items: { type: 'string' } },
                    roles: { type: 'array', items: { type: 'string' } },
                    role_distribution: { type: 'object', additionalProperties: { type: 'number' } },
                    competency_score: { type: 'integer', minimum: 0, maximum: 10, nullable: true, example: 8, description: 'Patient allocation (POST /api/allocation): skill level 0-10. A patient can only be given to staff whose competency is at least the patient\'s acuity. Not set = the allocation request\'s defaults.competency_score (5). Sent to the solver as "competency".' },
                    min_assignment: { type: 'integer', minimum: 0, nullable: true, example: 1, description: 'Patient allocation: fewest patients per time block (soft unless the run makes it hard).' },
                    max_assignment: { type: 'integer', minimum: 0, nullable: true, example: 3, description: 'Patient allocation: most patients per time block. Must be >= min_assignment.' },
                    weekly_template: {
                      type: 'object',
                      description:
                        'Keyed by lowercase day name. Two supported shapes per day: (1) pool-based - used when the employee has a pool assigned - an object with a pool_id (or null) and a shift alias from /api/catalogs/shift; any alias not found in the catalog is normalized to "O" (off). (2) role-based - used when no pool is assigned - the legacy array of {start, end, role} blocks (empty array = day off). A given employee uses one shape consistently across the week.',
                      additionalProperties: {
                        oneOf: [
                          {
                            type: 'object',
                            description: 'Pool-based day',
                            properties: {
                              pool: { type: 'string', nullable: true, description: 'pool_id of the assigned resource pool, or null' },
                              shift: { type: 'string', description: 'Shift alias from the organization\'s shift catalog, e.g. "D", "E", "L", "N"; defaults to "O" if not recognized' },
                            },
                          },
                          {
                            type: 'array',
                            description: 'Role-based day (legacy, no pool assigned)',
                            items: {
                              type: 'object',
                              properties: {
                                start: { type: 'string' },
                                end: { type: 'string' },
                                role: { type: 'string' },
                              },
                            },
                          },
                        ],
                      },
                      example: {
                        monday: { pool: 'TRA-SUR-0001', shift: 'D' },
                        tuesday: { pool: null, shift: 'D' },
                        saturday: { pool: null, shift: 'O' },
                        sunday: { pool: null, shift: 'O' },
                      },
                    },
                    pool_assignments: { type: 'array', items: { type: 'object' } },
                  },
                },
              },
              required: ['organization_id', 'personal_details'],
            },
          },
        },
      },
      responses: {
        201: {
          description: 'Created',
          content: {
            'application/json': {
              schema: { type: 'object', properties: { data: { type: 'object', properties: { availableEntitlements: availableEntitlementsSchema } } } },
              example: {
                success: true,
                data: {
                  ...staffExample,
                  id: 60,
                  staff_id: 'STAFF-JD-0060',
                  name: 'Jane Doe',
                  email: 'jane.doe@hospital.test',
                  // Joined 13 Dec with yearly keys topping up on 1 Jan: round(value x 1/12); monthly keys in full.
                  availableEntitlements: {
                    yearlyEntitledLeaves: 2,
                    yearlyEntitledCMLeaves: 1,
                    monthlyEntitledPayedLeaves: 2,
                    yearlyEntitledCasualLeaves: 1,
                    yearlyEntitledPreferredShifts: 1,
                  },
                  created_at: '2026-12-13T10:00:00.000Z',
                  updated_at: '2026-12-13T10:00:00.000Z',
                },
                message: 'Staff member created successfully',
              },
            },
          },
        },
        400: { description: 'Validation error' },
      },
    },
    get: {
      tags: ['Staff'],
      summary: 'Get All Staff Members',
      parameters: [
        {
          name: 'orgId',
          in: 'query',
          required: false,
          schema: { type: 'number' },
          description: 'Filter by organization ID',
        },
      ],
      responses: {
        200: {
          description: 'Success. Each staff member includes their current `availableEntitlements` balance.',
          content: { 'application/json': { example: { success: true, data: [staffExample] } } },
        },
      },
    },
  },
  '/api/staff/{id}': {
    get: {
      tags: ['Staff'],
      summary: 'Get Staff Member By ID',
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'number' } }],
      responses: {
        200: { description: 'Success', content: { 'application/json': { example: { success: true, data: staffExample } } } },
        403: { description: 'Staff access denied' },
        404: { description: 'Staff member not found' },
      },
    },
    put: {
      tags: ['Staff'],
      summary: 'Update Staff Member',
      description: 'Changing `professional_primary_details.contract_id` adds the new contract\'s entitlements to `availableEntitlements`. ' + availableEntitlementsNote,
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'number' } }],
      requestBody: {
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                personal_details: { type: 'object' },
                professional_primary_details: { type: 'object' },
                professional_secondary_details: { type: 'object' },
              },
            },
            examples: {
              changeContract: {
                summary: 'Move to another contract: old one settled pro-rata if held < 364 days, then the new one added',
                value: { professional_primary_details: { contract_id: 'STA-0001' } },
              },
              changeWard: {
                summary: 'Move to another ward (department unchanged)',
                value: { professional_primary_details: { ward_id: 3 } },
              },
              removeWardAndDepartment: {
                summary: 'Remove ward and department',
                value: { professional_primary_details: { ward_id: null, department_id: null } },
              },
              contactDetails: {
                summary: 'Other updates leave availableEntitlements unchanged',
                value: { personal_details: { name: 'Nurse Ava Chen', phone: '+1 555 0100' } },
              },
            },
          },
        },
      },
      responses: {
        200: {
          description: 'Updated',
          content: {
            'application/json': {
              example: {
                success: true,
                data: {
                  ...staffExample,
                  contract_id: 'STA-0001',
                  // DYN-0001 held since 27 Sep (< 364 days), changed on 13 Dec: 1 month left in the cycle.
                  // Old yearly keys give back round(value × 1/12): 25 -> 23, CM 10 -> 9, Casual 12 -> 11, PS 12 -> 11.
                  // STA-0001's yearly keys added as round(value × 1/12): CM +1, Casual +1, yearlyLeaves +2,
                  // preferredShiftsPerYear +1 (STA-0001 uses the legacy static key names). Monthly: unchanged.
                  availableEntitlements: {
                    yearlyEntitledLeaves: 23,
                    yearlyEntitledCMLeaves: 10,
                    monthlyEntitledPayedLeaves: 2,
                    yearlyEntitledCasualLeaves: 12,
                    yearlyEntitledPreferredShifts: 11,
                    yearlyLeaves: 2,
                    preferredShiftsPerYear: 1,
                  },
                  contract_assigned_at: '2026-12-13T11:00:00.000Z',
                  updated_at: '2026-12-13T11:00:00.000Z',
                },
                message: 'Staff member updated successfully',
              },
            },
          },
        },
        400: { description: 'Validation error' },
        403: { description: 'Staff access denied' },
        404: { description: 'Staff member not found' },
      },
    },
    delete: {
      tags: ['Staff'],
      summary: 'Delete Staff Member',
      description: 'Also deletes the staff member\'s entitlement top-up history (entitlement_accruals).',
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'number' } }],
      responses: {
        200: { description: 'Deleted', content: { 'application/json': { example: { success: true, message: 'Staff member deleted successfully' } } } },
        404: { description: 'Staff member not found' },
      },
    },
  },
};
