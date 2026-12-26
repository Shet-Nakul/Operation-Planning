-- Optional ward on staff (same pattern as department_id / department).
ALTER TABLE "staff" ADD COLUMN "ward_id" INTEGER;
ALTER TABLE "staff" ADD COLUMN "ward" TEXT;

-- AddForeignKey
ALTER TABLE "staff" ADD CONSTRAINT "staff_ward_id_fkey" FOREIGN KEY ("ward_id") REFERENCES "wards"("id") ON DELETE SET NULL ON UPDATE CASCADE;
