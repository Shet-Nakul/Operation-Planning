import prisma from '../models/prisma';

// Keeps the `ward` string column in sync with the linked Ward's name (same as resolveDepartmentName).
export async function resolveWardName(wardId?: number | null): Promise<string | null> {
  if (!wardId) return null;
  const ward = await prisma.ward.findUnique({ where: { id: wardId } });
  return ward?.name ?? null;
}

// Error message when ward_id isn't a ward of the given organization; null when it's fine or not given.
export async function checkWardInOrganization(wardId: number | null | undefined, organizationId: number): Promise<string | null> {
  if (wardId === null || wardId === undefined) return null;
  const ward = await prisma.ward.findUnique({ where: { id: wardId }, select: { organization_id: true } });
  return ward && ward.organization_id === organizationId ? null : `ward_id ${wardId} does not exist in this organization`;
}
