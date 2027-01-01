import { Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import prisma from '../models/prisma';
import logger from '../config/logger';
import { getResolvedOrgId } from '../utils/getOrgFilter';

function requireOrgId(req: Request, res: Response): number | null {
  const orgId = getResolvedOrgId(req);
  if (!orgId) {
    res.status(400).json({ error: 'Organization ID is required. Pass orgId as a query param (admins) or authenticate with an org-scoped token.' });
    return null;
  }
  return orgId;
}

function str(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

/**
 * GET /api/rosterings
 *
 * Query params:
 *   view        = latest (default) | all | employee | pool | date | stats
 *   year        = YYYY   (optional; combined with month to pin a specific month)
 *   month       = M      (optional; combined with year to pin a specific month)
 *   employeeId  = staff_id  (required when view=employee)
 *   poolId      = pool_id   (required when view=pool)
 *   date        = YYYY-MM-DD (required when view=date)
 */
export async function queryRostering(req: Request, res: Response) {
  try {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;

    const view       = str(req.query.view as any) || 'latest';
    const year       = str(req.query.year as any);
    const month      = str(req.query.month as any);
    const employeeId = str(req.query.employeeId as any);
    const poolId     = str(req.query.poolId as any);
    const date       = str(req.query.date as any);

    // view=all: every rostering row for this org
    if (view === 'all') {
      const rows = await prisma.rostering.findMany({
        where: { organization_id: orgId },
        orderBy: { created_at: 'desc' },
      });
      return res.json({ success: true, data: rows });
    }

    // employee / pool / date: Postgres returns only the requested key of that view, not the
    // whole month row (three views of every staff member, ~1 MB for a 400-staff month).
    const sliceViews: Record<string, { column: string; key?: string; param: string }> = {
      employee: { column: 'employee_centric', key: employeeId, param: 'employeeId' },
      pool: { column: 'pool_centric', key: poolId, param: 'poolId' },
      date: { column: 'date_centric', key: date, param: 'date' },
    };
    const slice = sliceViews[view];
    if (slice) {
      if (!slice.key) return res.status(400).json({ error: `${slice.param} is required for view=${view}` });
      const pinned = year && month;
      const column = Prisma.raw(`"${slice.column}"`);
      const rows = await prisma.$queryRaw<Array<{ value: unknown }>>`
        SELECT ${column} -> ${slice.key} AS value FROM "rosterings"
        WHERE "organization_id" = ${orgId}
          ${pinned ? Prisma.sql`AND "year" = ${Number(year)} AND "month" = ${Number(month)}` : Prisma.empty}
        ORDER BY "created_at" DESC LIMIT 1`;
      if (!rows.length) return res.status(404).json({ error: 'No rostering data found' });
      if (rows[0].value === null || rows[0].value === undefined) {
        const what = { employee: 'Employee', pool: 'Pool', date: 'Date' }[view as 'employee' | 'pool' | 'date'];
        return res.status(404).json({ error: `${what} not found in rostering data` });
      }
      return res.json({ success: true, data: rows[0].value });
    }

    // All other views: one row — specific month when year+month given, otherwise latest
    const whereClause: any = { organization_id: orgId };
    if (year && month) {
      whereClause.year  = Number(year);
      whereClause.month = Number(month);
    }

    const rostering = await prisma.rostering.findFirst({
      where: whereClause,
      orderBy: { created_at: 'desc' },
    });

    if (!rostering) {
      return res.status(404).json({ error: 'No rostering data found' });
    }

    switch (view) {
      case 'latest':
        return res.json({ success: true, data: rostering });

      case 'stats':
        return res.json({ success: true, data: rostering.stats });

      default:
        return res.status(400).json({ error: 'Invalid view. Use: latest, all, employee, pool, date, stats' });
    }
  } catch (err: any) {
    logger.error('Error in queryRostering', err);
    res.status(500).json({ error: 'An unexpected error occurred while retrieving rostering data' });
  }
}
