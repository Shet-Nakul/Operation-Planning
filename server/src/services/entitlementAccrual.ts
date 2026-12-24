import cron from 'node-cron';
import prisma from '../models/prisma';
import logger from '../config/logger';
import { entitlementsFromConfiguration } from './staffEntitlements';
import { accrualPeriodFor, leaveTypesByKey, LeaveTypeInfo, monthlyTopUpAllowed, periodKindOf } from './entitlementPeriods';
import { appTimeZone, appToday } from '../config/appTime';

/**
 * Periodic top-ups of Staff.availableEntitlements from the staff member's contract.
 *
 *  - monthly keys (monthly...):  + contract value once a month, on the leave type's
 *    effective_from day of the month (the 1st for keys with no leave type)
 *  - yearly keys (yearly..., legacy ...PerYear):  + contract value once a year, on the
 *    leave type's effective_from day+month (1 January for keys with no leave type,
 *    e.g. yearlyEntitledPreferredShifts)
 *
 * Only keys that exist both in the staff member's current contract and in their
 * availableEntitlements are topped up; any other key is left alone.
 * A key that belongs to a leave type is only topped up while that leave type is
 * ACTIVE and its effective_from date has been reached. A monthly top-up is skipped
 * entirely if its date is within 28 days of the staff member joining (created_at).
 *
 * Every top-up is written to entitlement_accruals with a unique (staff, key, period),
 * so each period is added at most once even if the job runs again or the server
 * restarts. When entitlements are copied from a contract (staff create / contract
 * change), the current period is recorded as a GRANT, so that period isn't topped
 * up again; the first top-up is the next period.
 *
 * Runs daily at 00:01 UTC and once at boot; anything due and not yet recorded for
 * the current period is applied, so a missed run catches up on the next one.
 * Only the current period is applied, never several missed ones.
 */

/** Apply every top-up that is due today and not yet recorded. Returns the number applied. */
export async function runEntitlementAccrual(today: Date = appToday()): Promise<number> {
  const contracts = await prisma.contract.findMany({ select: { organization_id: true, contract_id: true, configuration: true } });
  const contractValues = new Map(contracts.map((c) => [`${c.organization_id}|${c.contract_id}`, entitlementsFromConfiguration(c.configuration)]));
  const staffList = await prisma.staff.findMany({
    where: { contract_id: { not: null } },
    select: { id: true, organization_id: true, contract_id: true, staff_id: true, created_at: true },
  });
  const typesCache = new Map<number, Map<string, LeaveTypeInfo>>();

  let applied = 0;
  for (const member of staffList) {
    const values = contractValues.get(`${member.organization_id}|${member.contract_id}`);
    if (!values || !Object.keys(values).length) continue;
    if (!typesCache.has(member.organization_id)) typesCache.set(member.organization_id, await leaveTypesByKey(prisma, member.organization_id));
    const types = typesCache.get(member.organization_id)!;

    const due = Object.entries(values).flatMap(([key, amount]) => {
      const period = accrualPeriodFor(key, today, types.get(key));
      // Month whose top-up date is within 28 days of joining: skipped for good.
      if (period && periodKindOf(key) === 'monthly' && !monthlyTopUpAllowed(member.created_at, period)) return [];
      return period && amount > 0 ? [{ key, amount, period }] : [];
    });
    if (!due.length) continue;

    try {
      applied += await prisma.$transaction(async (tx) => {
        // Same lock as leave approval, so a top-up and a deduction can't overwrite each other.
        await tx.$queryRaw`SELECT id FROM "staff" WHERE id = ${member.id} FOR UPDATE`;
        const row = await tx.staff.findUniqueOrThrow({ where: { id: member.id }, select: { availableEntitlements: true } });
        const balances = { ...((row.availableEntitlements ?? {}) as Record<string, number>) };
        let changed = 0;
        for (const { key, amount, period } of due) {
          // Only keys the staff member's availableEntitlements already has are topped up;
          // a contract key they don't have (e.g. added to the contract later) is ignored.
          if (typeof balances[key] !== 'number') continue;
          const inserted = await tx.entitlementAccrual.createMany({
            data: [{ organization_id: member.organization_id, staff_id: member.id, entitlement_key: key, period, kind: 'ACCRUAL', amount }],
            skipDuplicates: true,
          });
          if (!inserted.count) continue; // this period was already granted/topped up
          balances[key] += amount;
          changed++;
          logger.info(`Entitlement top-up: staff ${member.staff_id} ${key} +${amount} (period ${period})`);
        }
        if (changed) await tx.staff.update({ where: { id: member.id }, data: { availableEntitlements: balances } });
        return changed;
      });
    } catch (err) {
      logger.error(`Entitlement top-up failed for staff ${member.staff_id}`, err);
    }
  }
  return applied;
}

export function startEntitlementAccrualScheduler(): void {
  const run = () =>
    runEntitlementAccrual()
      .then((n) => { if (n) logger.info(`Entitlement accrual: ${n} top-up(s) applied`); })
      .catch((err) => logger.error('Entitlement accrual run failed', err));

  cron.schedule('1 0 * * *', run, { timezone: appTimeZone(), noOverlap: true, name: 'entitlement-accrual' });
  run(); // catch up anything missed while the server was down
  logger.info(`Entitlement accrual scheduler started (daily at 00:01 ${appTimeZone()}: monthly keys on their effective-from day of month, yearly keys on their effective-from date)`);
}
