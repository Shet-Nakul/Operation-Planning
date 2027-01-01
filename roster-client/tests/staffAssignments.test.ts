import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activeCatalogOptions, staffAssignmentChanges } from '../src/lib/staffAssignments';

test('staff updates send department and ward only when they change, using null to clear', () => {
  const previous = { departmentId: 3, wardId: 7 };

  assert.deepEqual(staffAssignmentChanges(previous, { departmentId: 3, wardId: 7 }), {});
  assert.deepEqual(staffAssignmentChanges(previous, { departmentId: 3, wardId: 9 }), { ward_id: 9 });
  assert.deepEqual(staffAssignmentChanges(previous, { departmentId: undefined, wardId: undefined }), { department_id: null, ward_id: null });
  assert.deepEqual(staffAssignmentChanges({ departmentId: undefined, wardId: undefined }, { departmentId: undefined, wardId: 2 }), { ward_id: 2 });
});

test('catalog options hide inactive entries unless one is the current assignment', () => {
  const wards = [
    { id: 1, name: 'Ward A', status: 'ACTIVE' },
    { id: 2, name: 'Ward B', status: 'INACTIVE' },
    { id: 3, name: 'Ward C' },
  ];

  assert.deepEqual(activeCatalogOptions(wards).map(option => option.value), ['1', '3']);
  assert.deepEqual(activeCatalogOptions(wards, 2), [
    { value: '1', label: 'Ward A' },
    { value: '2', label: 'Ward B (inactive)' },
    { value: '3', label: 'Ward C' },
  ]);
});
