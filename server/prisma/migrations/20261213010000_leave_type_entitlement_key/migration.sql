-- LeaveType.entitlement_key: the Contract.configuration.annualEntitlements key for
-- this leave type, e.g. yearlyEntitledAnnualLeaves / monthlyEntitledPayedLeaves.

ALTER TABLE "leave_types" ADD COLUMN "entitlement_key" TEXT;

-- Backfill existing rows the same way the API derives it (leaveEntitlementKeyFromName):
-- drop a trailing "Leave"/"Leaves", capitalise the first letter of each ASCII word,
-- keep the rest as written, then wrap as yearlyEntitled<Name>Leaves.
UPDATE "leave_types" lt
SET "entitlement_key" = 'yearlyEntitled' || COALESCE((
      SELECT string_agg(upper(left(w, 1)) || substr(w, 2), '' ORDER BY ord)
      FROM regexp_split_to_table(
             regexp_replace(trim(lt."name"), '\s*leaves?$', '', 'i'),
             '[^A-Za-z0-9]+') WITH ORDINALITY AS t(w, ord)
      WHERE w <> ''
    ), '') || 'Leaves';

-- Names that were entirely non-Latin would all collapse to the same key; make them
-- unique with the row id (rename via the API if needed).
UPDATE "leave_types" a
SET "entitlement_key" = 'yearlyEntitledLeaveType' || a."id" || 'Leaves'
WHERE EXISTS (
  SELECT 1 FROM "leave_types" b
  WHERE b."organization_id" = a."organization_id"
    AND b."entitlement_key" = a."entitlement_key"
    AND b."id" < a."id"
);

ALTER TABLE "leave_types" ALTER COLUMN "entitlement_key" SET NOT NULL;

CREATE UNIQUE INDEX "leave_types_organization_id_entitlement_key_key" ON "leave_types"("organization_id", "entitlement_key");
