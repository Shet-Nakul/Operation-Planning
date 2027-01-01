import type { StaffMember } from '../components/staff/types';

type CatalogRow = { id: number; name: string; status?: string | null };

/** Selectable catalog options: active rows, plus the currently assigned row even if it is now inactive. */
export function activeCatalogOptions(rows: CatalogRow[], currentId?: number) {
  return rows
    .filter(row => String(row.status ?? 'ACTIVE').toUpperCase() === 'ACTIVE' || row.id === currentId)
    .map(row => ({
      value: String(row.id),
      label: String(row.status ?? 'ACTIVE').toUpperCase() === 'ACTIVE' ? row.name : `${row.name} (inactive)`,
    }));
}

type Assignments = Pick<StaffMember, 'departmentId' | 'wardId'>;

/**
 * Department/ward fields for a staff update. A field is included only when it changed, because
 * the server treats an omitted field as "unchanged" and null as "clear the assignment".
 */
export function staffAssignmentChanges(previous: Assignments | undefined, next: Assignments) {
  const changes: { department_id?: number | null; ward_id?: number | null } = {};
  if (previous?.departmentId !== next.departmentId) changes.department_id = next.departmentId ?? null;
  if (previous?.wardId !== next.wardId) changes.ward_id = next.wardId ?? null;
  return changes;
}
