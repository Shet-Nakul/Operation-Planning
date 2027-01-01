-- Monthly entitlement periods are now the cycle's start date ("YYYY-MM-DD", the leave
-- type's effective_from day of the month) instead of "YYYY-MM". Every leave type's
-- effective_from is still the 1st here, so existing "YYYY-MM" rows become "YYYY-MM-01".
UPDATE "entitlement_accruals"
SET "period" = "period" || '-01'
WHERE "period" ~ '^\d{4}-\d{2}$';
