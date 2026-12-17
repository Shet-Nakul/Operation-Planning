import prisma from '../models/prisma';

// Keeps the `ward` string column in sync with the linked Ward's name (same as resolveDepartmentName).
export async function resolveWardName(wardId?: number | null): Promise<string | null> {
  if (!wardId) return null;
  const ward = await prisma.ward.findUnique({ where: { id: wardId } });
  return ward?.name ?? null;
}
