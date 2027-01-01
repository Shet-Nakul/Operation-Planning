-- Custom unit fields: definitions on the pool, values on each unit.
ALTER TABLE "renewable_resource_pools" ADD COLUMN "unit_fields" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "resource_units" ADD COLUMN "fields" JSONB NOT NULL DEFAULT '{}';
