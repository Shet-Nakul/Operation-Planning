-- Staff.available_leaves (leave keys only) becomes Staff.availableEntitlements
-- (column available_entitlements): a verbatim copy of the contract's
-- configuration.annualEntitlements, including e.g. yearlyEntitledPreferredShifts.
ALTER TABLE "staff" RENAME COLUMN "available_leaves" TO "available_entitlements";

-- Re-copy from each staff member's current contract (matched by contract_id code
-- within the organization). Numeric entries only. Staff with no matching contract get {}.
UPDATE "staff" s
SET "available_entitlements" = COALESCE((
  SELECT jsonb_object_agg(kv.key, kv.value)
  FROM "contracts" c
  CROSS JOIN LATERAL jsonb_each(
    CASE WHEN jsonb_typeof(c."configuration"->'annualEntitlements') = 'object'
         THEN c."configuration"->'annualEntitlements' ELSE '{}'::jsonb END
  ) AS kv
  WHERE c."organization_id" = s."organization_id"
    AND c."contract_id" = s."contract_id"
    AND jsonb_typeof(kv.value) = 'number'
), '{}'::jsonb);
