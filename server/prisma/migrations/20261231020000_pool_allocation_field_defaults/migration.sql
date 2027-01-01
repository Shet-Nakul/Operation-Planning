-- Give the allocation staff fields (competency_score, min_assignment, max_assignment) a default
-- in every staff pool that still has none, then fill staff values that are still null from
-- their first assigned pool that defines the key. Values someone already set are never changed.

-- 1. Pool defaults. Competency by the pool's primary role (same rule as the seed):
--    Charge Nurse 10, Senior ... 8, Nursing Assistant / Environmental Services Worker 4, others 7.
--    min_assignment 1, max_assignment 4.
UPDATE "resource_pools" p
SET "staff_fields" = (
  SELECT jsonb_agg(
           CASE
             WHEN f->>'key' IN ('competency_score', 'min_assignment', 'max_assignment')
                  AND (f->'default' IS NULL OR f->'default' = 'null'::jsonb)
             THEN f || jsonb_build_object('default',
                    CASE f->>'key'
                      WHEN 'min_assignment' THEN 1
                      WHEN 'max_assignment' THEN 4
                      ELSE CASE
                        WHEN p."primary_role" ILIKE 'charge nurse' THEN 10
                        WHEN p."primary_role" ILIKE 'senior%' THEN 8
                        WHEN p."primary_role" ILIKE 'nursing assistant'
                          OR p."primary_role" ILIKE 'environmental services%' THEN 4
                        ELSE 7
                      END
                    END)
             ELSE f
           END
           ORDER BY ord)
  FROM jsonb_array_elements(p."staff_fields") WITH ORDINALITY AS t(f, ord)
)
WHERE jsonb_typeof(p."staff_fields") = 'array'
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(p."staff_fields") f
    WHERE f->>'key' IN ('competency_score', 'min_assignment', 'max_assignment')
      AND (f->'default' IS NULL OR f->'default' = 'null'::jsonb)
  );

-- 2. Staff pool_fields follow their assigned pools: every key a staff member's assigned pools
--    define is added if missing, or filled if still null, with the default of the first assigned
--    pool (pool_assignments order) that defines it. Existing non-null values are kept.
UPDATE "staff" s
SET "pool_fields" = COALESCE(CASE WHEN jsonb_typeof(s."pool_fields") = 'object' THEN s."pool_fields" END, '{}'::jsonb) || filled.vals
FROM (
  SELECT x."id", jsonb_object_agg(x.key, x.def) AS vals
  FROM (
    SELECT DISTINCT ON (st."id", f->>'key')
           st."id", f->>'key' AS key, COALESCE(f->'default', 'null'::jsonb) AS def, st."pool_fields" AS pf
    FROM "staff" st
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(st."pool_assignments") = 'array' THEN st."pool_assignments" ELSE '[]'::jsonb END)
         WITH ORDINALITY AS a(pa, ord)
    JOIN "resource_pools" rp ON rp."organization_id" = st."organization_id" AND rp."pool_id" = a.pa->>'pool_id'
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(rp."staff_fields") = 'array' THEN rp."staff_fields" ELSE '[]'::jsonb END) AS f
    WHERE f->>'key' IS NOT NULL
    ORDER BY st."id", f->>'key', a.ord
  ) x
  WHERE NOT (x.pf ? x.key) OR x.pf->x.key = 'null'::jsonb
  GROUP BY x."id"
) filled
WHERE s."id" = filled."id";
