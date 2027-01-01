-- competency_score / min_assignment / max_assignment move from fixed staff columns to pool fields.

-- 1. Every staff pool defines the three fields (type number, no default) unless it already has them.
UPDATE "resource_pools" p
SET "staff_fields" = p."staff_fields" || (
  SELECT COALESCE(jsonb_agg(d.def ORDER BY d.ord), '[]'::jsonb)
  FROM (VALUES
    (1, '{"key": "competency_score", "label": "Competency (0-10)", "type": "number", "default": null}'::jsonb),
    (2, '{"key": "min_assignment", "label": "Min beds per block", "type": "number", "default": null}'::jsonb),
    (3, '{"key": "max_assignment", "label": "Max beds per block", "type": "number", "default": null}'::jsonb)
  ) AS d(ord, def)
  WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p."staff_fields") e WHERE e->>'key' = d.def->>'key')
);

-- 2. Staff in at least one pool get the three keys (null when not set); existing values are copied over.
--    Staff in no pool keep only the values they had.
UPDATE "staff" s
SET "pool_fields" =
  CASE WHEN jsonb_typeof(s."pool_assignments") = 'array' AND jsonb_array_length(s."pool_assignments") > 0
       THEN jsonb_build_object('competency_score', NULL, 'min_assignment', NULL, 'max_assignment', NULL)
       ELSE '{}'::jsonb END
  || s."pool_fields"
  || jsonb_strip_nulls(jsonb_build_object(
       'competency_score', s."competency_score",
       'min_assignment', s."min_assignment",
       'max_assignment', s."max_assignment"));

-- 3. Drop the fixed columns.
ALTER TABLE "staff" DROP COLUMN "competency_score",
                    DROP COLUMN "min_assignment",
                    DROP COLUMN "max_assignment";
