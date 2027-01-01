-- Name-based codes for departments and wards: first 3 letters of the first two words of the name
-- (letters and digits only, upper case) + a 4-digit number, numbered per prefix within each
-- organization in id order. Example: "Internal Medicine" -> INT-MED-0001, "Surgery" -> SUR-0001.

ALTER TABLE "departments" ADD COLUMN "code" TEXT;
ALTER TABLE "wards" ADD COLUMN "code" TEXT;

CREATE FUNCTION pg_temp.name_code_prefix(name TEXT) RETURNS TEXT AS $$
  SELECT COALESCE(NULLIF(string_agg(upper(left(w, 3)), '-' ORDER BY n), ''), 'X')
  FROM (
    SELECT w, n
    FROM unnest(regexp_split_to_array(trim(name), '\s+')) WITH ORDINALITY AS t(raw, n)
    CROSS JOIN LATERAL (SELECT regexp_replace(raw, '[^A-Za-z0-9]', '', 'g') AS w) c
    WHERE w <> ''
    ORDER BY n
    LIMIT 2
  ) words
$$ LANGUAGE sql IMMUTABLE;

UPDATE "departments" d SET "code" = x.code
FROM (
  SELECT id, pg_temp.name_code_prefix(name) || '-' ||
         lpad((row_number() OVER (PARTITION BY organization_id, pg_temp.name_code_prefix(name) ORDER BY id))::text, 4, '0') AS code
  FROM "departments"
) x
WHERE d.id = x.id;

UPDATE "wards" w SET "code" = x.code
FROM (
  SELECT id, pg_temp.name_code_prefix(name) || '-' ||
         lpad((row_number() OVER (PARTITION BY organization_id, pg_temp.name_code_prefix(name) ORDER BY id))::text, 4, '0') AS code
  FROM "wards"
) x
WHERE w.id = x.id;

ALTER TABLE "departments" ALTER COLUMN "code" SET NOT NULL;
ALTER TABLE "wards" ALTER COLUMN "code" SET NOT NULL;

CREATE UNIQUE INDEX "departments_organization_id_code_key" ON "departments"("organization_id", "code");
CREATE UNIQUE INDEX "wards_organization_id_code_key" ON "wards"("organization_id", "code");
