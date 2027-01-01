-- Optional ward on HR resource pools, same pattern as department_id / department.
ALTER TABLE "resource_pools" ADD COLUMN "ward_id" INTEGER,
ADD COLUMN "ward" TEXT;

ALTER TABLE "resource_pools" ADD CONSTRAINT "resource_pools_ward_id_fkey" FOREIGN KEY ("ward_id") REFERENCES "wards"("id") ON DELETE SET NULL ON UPDATE CASCADE;
