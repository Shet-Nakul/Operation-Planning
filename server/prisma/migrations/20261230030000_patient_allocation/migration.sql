-- Patient allocation: staff competency/limits and saved allocation blocks.
-- AlterTable
ALTER TABLE "staff" ADD COLUMN     "competency_score" INTEGER,
ADD COLUMN     "max_assignment" INTEGER,
ADD COLUMN     "min_assignment" INTEGER;

-- CreateTable
CREATE TABLE "patient_allocations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" INTEGER NOT NULL,
    "run_id" UUID NOT NULL,
    "scope" TEXT NOT NULL,
    "staff_id" TEXT NOT NULL,
    "start_at" TIMESTAMP(3) NOT NULL,
    "end_at" TIMESTAMP(3) NOT NULL,
    "bed_ids" JSONB NOT NULL DEFAULT '[]',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "patient_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "patient_allocations_organization_id_scope_end_at_idx" ON "patient_allocations"("organization_id", "scope", "end_at");

