-- Whether the solver must meet a pool's demand exactly (sent as pool_demand_hard). Existing pools default to true.
ALTER TABLE "resource_pools" ADD COLUMN "demand_hard" BOOLEAN NOT NULL DEFAULT true;
