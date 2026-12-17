-- Data-only migration: add the new annualEntitlements keys to existing contracts.
-- Keys follow <yearly|monthly>Entitled[Name]<Leaves|PreferredShifts> (see src/utils/annualEntitlements.ts).
-- Defaults go on the LEFT of `||`, so any value a contract already has is kept as is.
UPDATE "contracts"
SET "configuration" = jsonb_set(
      "configuration",
      '{annualEntitlements}',
      '{"yearlyEntitledCasualLeaves": 12, "yearlyEntitledCMLeaves": 10, "monthlyEntitledPayedLeaves": 2}'::jsonb
        || COALESCE(
             CASE WHEN jsonb_typeof("configuration"->'annualEntitlements') = 'object'
                  THEN "configuration"->'annualEntitlements' END,
             '{}'::jsonb),
      true)
WHERE jsonb_typeof("configuration") = 'object';
