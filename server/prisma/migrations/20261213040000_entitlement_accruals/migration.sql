-- Periodic top-ups of Staff.availableEntitlements (src/services/entitlementAccrual.ts).

-- 1. LeaveType.effective_from (YYYY-MM-DD): top-ups start on this date; for yearly keys
--    its day+month is the yearly top-up date. Existing leave types: 1 January.
ALTER TABLE "leave_types" ADD COLUMN "effective_from" TEXT;
UPDATE "leave_types" SET "effective_from" = to_char(date_trunc('year', current_date), 'YYYY-MM-DD');
ALTER TABLE "leave_types" ALTER COLUMN "effective_from" SET NOT NULL;

-- 2. Ledger: one row per staff member, key and period (unique => never added twice).
CREATE TABLE "entitlement_accruals" (
    "id" SERIAL NOT NULL,
    "organization_id" INTEGER NOT NULL,
    "staff_id" INTEGER NOT NULL,
    "entitlement_key" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "entitlement_accruals_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "entitlement_accruals_organization_id_idx" ON "entitlement_accruals"("organization_id");
CREATE UNIQUE INDEX "entitlement_accruals_staff_id_entitlement_key_period_key" ON "entitlement_accruals"("staff_id", "entitlement_key", "period");
ALTER TABLE "entitlement_accruals" ADD CONSTRAINT "entitlement_accruals_staff_id_fkey" FOREIGN KEY ("staff_id") REFERENCES "staff"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 3. Baseline: today's balances count as the current period's grant, so the first
--    top-up is the next period (next 1st of the month / next 1 January, since every
--    leave type's effective_from is 1 January at this point).
INSERT INTO "entitlement_accruals" ("organization_id", "staff_id", "entitlement_key", "period", "kind", "amount")
SELECT s."organization_id", s."id", kv.key,
       CASE WHEN kv.key LIKE 'monthly%' THEN to_char(current_date, 'YYYY-MM')
            ELSE to_char(date_trunc('year', current_date), 'YYYY-MM-DD') END,
       'GRANT',
       (kv.value)::text::double precision
FROM "staff" s
CROSS JOIN LATERAL jsonb_each(s."available_entitlements") AS kv
WHERE jsonb_typeof(kv.value) = 'number'
  AND (kv.key LIKE 'monthly%' OR kv.key LIKE 'yearly%' OR kv.key LIKE '%PerYear')
ON CONFLICT DO NOTHING;
