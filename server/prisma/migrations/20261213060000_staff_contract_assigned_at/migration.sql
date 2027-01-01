-- When the staff member's current contract was assigned. Existing staff: their join date.
ALTER TABLE "staff" ADD COLUMN "contract_assigned_at" TIMESTAMP(3);
UPDATE "staff" SET "contract_assigned_at" = "created_at" WHERE "contract_assigned_at" IS NULL;
