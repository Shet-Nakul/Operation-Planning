import { NextFunction, Request, Response } from 'express';

/**
 * `router.param('id', intIdParam)`: the `:id` of these routes is a numeric database id.
 * Anything else (e.g. "RMC-0296") is a client error (400), not a Prisma crash (500).
 */
export function intIdParam(_req: Request, res: Response, next: NextFunction, value: string) {
  if (!/^[1-9]\d{0,9}$/.test(value) || Number(value) > 2147483647) {
    return res.status(400).json({ error: `id must be a positive integer (got "${value}")` });
  }
  next();
}
