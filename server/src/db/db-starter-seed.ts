/**
 * Starter seed: login roles, the Super Admin and the base organization from seed-data.ts
 * ("Riverside Medical Center", 400 staff, 5 wards, 23 staff pools, 5 bed pools).
 *
 *   npm run seed                 seed an empty database (does nothing if any organization exists)
 *   npm run seed -- --reset      delete the seed organization and create it again; other
 *                                organizations are left alone
 *   (in Docker: node dist/db/db-starter-seed.js [--reset]; the entrypoint runs it on every start)
 */
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcrypt';
import { createSeedOrganization, deleteSeedOrganization, SEED_ORG_NAME } from './seed-data';

const prisma = new PrismaClient();

const ROLES = [
  { name: 'ADMIN', description: 'Administrator' },
  { name: 'USER', description: 'Standard User' },
  { name: 'SUPERADMIN', description: 'Super Admin User' },
];

async function ensureRoles(): Promise<void> {
  for (const role of ROLES) {
    await prisma.role.upsert({ where: { name: role.name }, update: {}, create: role });
  }
}

async function ensureSuperAdmin(): Promise<void> {
  const superAdminRole = await prisma.role.findUniqueOrThrow({ where: { name: 'SUPERADMIN' } });
  const superAdminEmail = process.env.SUPER_ADMIN_EMAIL || 'superadmin@karmarker.com';
  await prisma.user.upsert({
    where: { email: superAdminEmail },
    update: {},
    create: {
      role_id: superAdminRole.id,
      first_name: 'Super',
      last_name: 'Admin',
      email: superAdminEmail,
      password_hash: await bcrypt.hash(process.env.SUPER_ADMIN_PASSWORD || 'Karmarker@2026', 10),
    },
  });
}

export async function main(): Promise<void> {
  const reset = process.argv.includes('--reset');
  try {
    if (reset) {
      console.log(`db-starter-seed: --reset, rebuilding "${SEED_ORG_NAME}"...`);
      await deleteSeedOrganization(prisma);
    } else {
      // Seed only a fresh database (new/empty volume). If the mounted volume already holds
      // data, leave it exactly as it is, so deleted rows don't reappear on every restart.
      const existingOrgs = await prisma.organization.count();
      if (existingOrgs > 0) {
        console.log(`db-starter-seed: database already has data (${existingOrgs} organization(s)); skipping seed`);
        return;
      }
      console.log('db-starter-seed: empty database detected; seeding...');
    }
    await ensureRoles();
    await ensureSuperAdmin();
    await createSeedOrganization(prisma);
    console.log('db-starter-seed: done; Super Admin ensured');
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

void main();
