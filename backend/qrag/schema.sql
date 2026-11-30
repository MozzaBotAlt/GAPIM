CREATE TABLE IF NOT EXISTS artworks (
  qr_id TEXT PRIMARY KEY,
  barcode_id UUID NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  title VARCHAR(160) NOT NULL CHECK (length(trim(title)) > 0),
  description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 5000),
  image_url TEXT NOT NULL CHECK (image_url ~ '^https://'),
  image_public_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE artworks
  ADD COLUMN IF NOT EXISTS barcode_id UUID;

ALTER TABLE artworks
  ADD COLUMN IF NOT EXISTS image_public_id TEXT;

UPDATE artworks
SET barcode_id = gen_random_uuid()
WHERE barcode_id IS NULL;

ALTER TABLE artworks
  ALTER COLUMN barcode_id SET DEFAULT gen_random_uuid(),
  ALTER COLUMN barcode_id SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS artworks_barcode_id_key
  ON artworks (barcode_id);

CREATE INDEX IF NOT EXISTS artworks_created_at_idx
  ON artworks (created_at DESC);
