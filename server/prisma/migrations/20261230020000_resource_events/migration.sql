-- Change history of renewable resource pools and units.
-- CreateTable
CREATE TABLE "resource_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" INTEGER NOT NULL,
    "pool_id" TEXT NOT NULL,
    "unit_id" TEXT,
    "event_type" TEXT NOT NULL,
    "changes" JSONB NOT NULL DEFAULT '{}',
    "details" JSONB NOT NULL DEFAULT '{}',
    "reason" TEXT,
    "actor_user_id" INTEGER,
    "occurred_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "resource_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "resource_events_unit_id_occurred_at_idx" ON "resource_events"("unit_id", "occurred_at");

-- CreateIndex
CREATE INDEX "resource_events_pool_id_occurred_at_idx" ON "resource_events"("pool_id", "occurred_at");

-- CreateIndex
CREATE INDEX "resource_events_organization_id_occurred_at_idx" ON "resource_events"("organization_id", "occurred_at");

