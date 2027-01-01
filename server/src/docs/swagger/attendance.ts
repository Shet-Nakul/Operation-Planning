import { OpenAPIV3 } from 'openapi-types';

const attendanceExample = {
  id: '3f2b8c1e-7a4d-4e9b-9c61-2d5e8f0a1b7c',
  organization_id: 1,
  staff_id: 'STAFF-0020',
  staff_name: 'Jessica Moore',
  shift_id: 1,
  shift_name: 'Day',
  shift_alias: 'D',
  date: '2026-12-14',
  status: 'PRESENT',
  created_by: 3,
  created_by_name: 'Org Admin',
  updated_by: 3,
  updated_by_name: 'Org Admin',
  created_at: '2026-12-15T03:39:07.967Z',
  updated_at: '2026-12-15T03:39:07.967Z',
};

const statusSchema: OpenAPIV3.SchemaObject = { type: 'string', enum: ['PRESENT', 'ABSENT'] };
const dateSchema: OpenAPIV3.SchemaObject = { type: 'string', format: 'date', example: '2026-12-14' };
const idParam: OpenAPIV3.ParameterObject = {
  name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' },
  example: '3f2b8c1e-7a4d-4e9b-9c61-2d5e8f0a1b7c', description: 'Attendance entry id (UUID)',
};

const notes =
  'One entry per staff member, date and shift. `created_by` / `updated_by` are set by the server to the logged-in user ' +
  '(they cannot be sent). Writes need ADMIN, or a `write:attendance` / `manage:attendance` permission.\n\n' +
  '**Bed assignment:** marking someone PRESENT writes their allocated beds for the block running now onto each bed ' +
  '(`assigned_to` / `assigned_at` / `estimated_release` on `/api/resources/units`). Changing them to ABSENT, or deleting the entry, ' +
  'releases those beds. See Bed Allocation.';

export const attendanceDocs: OpenAPIV3.PathsObject = {
  '/api/attendance': {
    post: {
      tags: ['Attendance'],
      summary: 'Record attendance',
      description: notes,
      requestBody: {
        content: {
          'application/json': {
            schema: {
              type: 'object',
              additionalProperties: false,
              properties: {
                staff_id: { type: 'string', example: 'STAFF-0020', description: 'Staff external id' },
                shift_id: { type: 'number', example: 1, description: 'Active shift from /api/catalogs/shift' },
                date: dateSchema,
                status: statusSchema,
                organization_id: { type: 'number', description: 'SUPERADMIN only; other users always use their own organization' },
              },
              required: ['staff_id', 'shift_id', 'date', 'status'],
            },
            examples: {
              present: { value: { staff_id: 'STAFF-0020', shift_id: 1, date: '2026-12-14', status: 'PRESENT' } },
              absent: { value: { staff_id: 'STAFF-0020', shift_id: 4, date: '2026-12-14', status: 'ABSENT' } },
            },
          },
        },
      },
      responses: {
        201: { description: 'Created', content: { 'application/json': { example: { success: true, data: attendanceExample, message: 'Attendance recorded successfully' } } } },
        400: {
          description: 'Validation error',
          content: {
            'application/json': {
              examples: {
                badStatus: { value: { error: "Invalid enum value. Expected 'PRESENT' | 'ABSENT', received 'LATE'" } },
                unknownStaff: { value: { error: 'staff_id NOPE-1 does not exist in this organization' } },
                unknownShift: { value: { error: 'shift_id 99999 does not exist in this organization' } },
                inactiveShift: { value: { error: 'Shift "Night" is not active' } },
                badDate: { value: { error: 'date must be a valid date' } },
                serverField: { value: { error: "Unrecognized key(s) in object: 'created_by'" } },
              },
            },
          },
        },
        403: { description: 'View-only account (no write:attendance permission)' },
        409: {
          description: 'An entry for this staff member, date and shift already exists',
          content: { 'application/json': { example: { error: 'Attendance for this staff member, date and shift already exists; update that entry instead.' } } },
        },
      },
    },
    get: {
      tags: ['Attendance'],
      summary: 'List attendance',
      description: 'Newest date first. All filters are optional and can be combined.',
      parameters: [
        { name: 'orgId', in: 'query', schema: { type: 'number' }, description: 'SUPERADMIN only' },
        { name: 'staffId', in: 'query', schema: { type: 'string' }, description: 'Staff external id, e.g. STAFF-0020' },
        { name: 'shiftId', in: 'query', schema: { type: 'number' } },
        { name: 'status', in: 'query', schema: statusSchema },
        { name: 'date', in: 'query', schema: dateSchema, description: 'Exact date (overrides from/to)' },
        { name: 'from', in: 'query', schema: dateSchema, description: 'From this date, inclusive' },
        { name: 'to', in: 'query', schema: dateSchema, description: 'Up to this date, inclusive' },
      ],
      responses: {
        200: {
          description: 'Success',
          content: {
            'application/json': {
              example: { success: true, data: [attendanceExample, { ...attendanceExample, id: '9a6d2f40-1c3b-4b8e-8f27-6e0c5d4a9b13', staff_id: 'STAFF-0021', staff_name: 'Mark Ellis', status: 'ABSENT' }] },
            },
          },
        },
        400: { description: 'Invalid date / status filter' },
      },
    },
  },
  '/api/attendance/{id}': {
    get: {
      tags: ['Attendance'],
      summary: 'Get attendance entry by id',
      parameters: [idParam],
      responses: {
        200: { description: 'Success', content: { 'application/json': { example: { success: true, data: attendanceExample } } } },
        400: { description: 'Invalid attendance id: must be a UUID' },
        404: { description: 'Attendance entry not found' },
      },
    },
    put: {
      tags: ['Attendance'],
      summary: 'Update attendance entry',
      description: 'Change the status, shift and/or date. `updated_by` becomes the logged-in user. ' + notes,
      parameters: [idParam],
      requestBody: {
        content: {
          'application/json': {
            schema: {
              type: 'object',
              additionalProperties: false,
              properties: { status: statusSchema, shift_id: { type: 'number' }, date: dateSchema },
            },
            examples: {
              markAbsent: { value: { status: 'ABSENT' } },
              correctShift: { value: { shift_id: 2 } },
            },
          },
        },
      },
      responses: {
        200: {
          description: 'Updated',
          content: { 'application/json': { example: { success: true, data: { ...attendanceExample, status: 'ABSENT' }, message: 'Attendance updated successfully' } } },
        },
        400: { description: 'Validation error, or nothing to update' },
        404: { description: 'Attendance entry not found' },
        409: { description: 'Another entry already exists for this staff member, date and shift' },
      },
    },
    delete: {
      tags: ['Attendance'],
      summary: 'Delete attendance entry',
      parameters: [idParam],
      responses: {
        200: { description: 'Deleted', content: { 'application/json': { example: { success: true, message: 'Attendance deleted successfully' } } } },
        404: { description: 'Attendance entry not found' },
      },
    },
  },
};
