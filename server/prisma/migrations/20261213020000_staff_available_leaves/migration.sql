-- Staff.available_leaves: leave balance per entitlement key, copied from the staff
-- member's contract (configuration.annualEntitlements, keys ending in "Leaves").
ALTER TABLE "staff" ADD COLUMN "available_leaves" JSONB NOT NULL DEFAULT '{}';

-- Backfill existing staff from their current contract (matched by contract_id code
-- within the organization). Same rules as leaveEntitlementsFromConfiguration():
-- only <yearly|monthly>Entitled[Name]Leaves keys with non-negative numbers; legacy
-- "yearlyLeaves" counts as yearlyEntitledLeaves unless that key also exists.
-- Staff whose contract_id matches no contract keep {}.
UPDATE "staff" s
SET "available_leaves" = sub.balances
FROM (
  SELECT st.id,
         COALESCE(jsonb_object_agg(e.k, e.v), '{}'::jsonb) AS balances
  FROM "staff" st
  JOIN "contracts" c
    ON c."organization_id" = st."organization_id" AND c."contract_id" = st."contract_id"
  CROSS JOIN LATERAL (
    SELECT CASE WHEN kv.key = 'yearlyLeaves' THEN 'yearlyEntitledLeaves' ELSE kv.key END AS k,
           kv.value AS v,
           kv.key AS raw
    FROM jsonb_each(
      CASE WHEN jsonb_typeof(c."configuration"->'annualEntitlements') = 'object'
           THEN c."configuration"->'annualEntitlements' ELSE '{}'::jsonb END
    ) AS kv
  ) e
  WHERE jsonb_typeof(e.v) = 'number'
    AND (e.v)::numeric >= 0
    AND e.k ~ '^(yearly|monthly)Entitled([A-Z][A-Za-z0-9]*)?Leaves$'
    AND NOT (e.raw = 'yearlyLeaves' AND c."configuration"->'annualEntitlements' ? 'yearlyEntitledLeaves')
  GROUP BY st.id
) sub
WHERE s.id = sub.id;
