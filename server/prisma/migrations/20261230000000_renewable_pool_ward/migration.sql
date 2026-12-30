-- Optional ward on renewable (physical) resource pools, same as resource_pools.ward_id / ward.
ALTER TABLE "renewable_resource_pools" ADD COLUMN "ward_id" INTEGER,
ADD COLUMN "ward" TEXT;

ALTER TABLE "renewable_resource_pools" ADD CONSTRAINT "renewable_resource_pools_ward_id_fkey" FOREIGN KEY ("ward_id") REFERENCES "wards"("id") ON DELETE SET NULL ON UPDATE CASCADE;
