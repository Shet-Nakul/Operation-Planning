-- Extra per-staff fields defined by staff pools, and each staff member's values for them.
ALTER TABLE "resource_pools" ADD COLUMN "staff_fields" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "staff" ADD COLUMN "pool_fields" JSONB NOT NULL DEFAULT '{}';
