CREATE TABLE IF NOT EXISTS artworks (
  qr_id TEXT PRIMARY KEY,
  barcode_id UUID NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  title VARCHAR(160) NOT NULL CHECK (length(trim(title)) > 0),
  description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 5000),
  artist VARCHAR(160),
  year VARCHAR(32),
  medium VARCHAR(160),
  image_url TEXT NOT NULL CHECK (image_url ~ '^https://'),
  image_public_id TEXT,
  accent VARCHAR(32),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE artworks
  ADD COLUMN IF NOT EXISTS barcode_id UUID;

ALTER TABLE artworks
  ADD COLUMN IF NOT EXISTS image_public_id TEXT,
  ADD COLUMN IF NOT EXISTS artist VARCHAR(160),
  ADD COLUMN IF NOT EXISTS student_class VARCHAR(160),
  ADD COLUMN IF NOT EXISTS student_batch VARCHAR(160),
  ADD COLUMN IF NOT EXISTS year VARCHAR(32),
  ADD COLUMN IF NOT EXISTS medium VARCHAR(160),
  ADD COLUMN IF NOT EXISTS accent VARCHAR(32),
  ADD COLUMN IF NOT EXISTS tour_order INTEGER,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ;

UPDATE artworks
SET barcode_id = gen_random_uuid()
WHERE barcode_id IS NULL;

UPDATE artworks
SET updated_at = created_at
WHERE updated_at IS NULL;

ALTER TABLE artworks
  ALTER COLUMN barcode_id SET DEFAULT gen_random_uuid(),
  ALTER COLUMN barcode_id SET NOT NULL,
  ALTER COLUMN updated_at SET DEFAULT NOW(),
  ALTER COLUMN updated_at SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS artworks_barcode_id_key
  ON artworks (barcode_id);

CREATE INDEX IF NOT EXISTS artworks_created_at_idx
  ON artworks (created_at DESC);

CREATE OR REPLACE FUNCTION set_artworks_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS artworks_updated_at_trigger ON artworks;

CREATE TRIGGER artworks_updated_at_trigger
BEFORE UPDATE ON artworks
FOR EACH ROW
EXECUTE FUNCTION set_artworks_updated_at();

CREATE TABLE IF NOT EXISTS qrag_admin_credentials (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  password_hash TEXT NOT NULL,
  token_version INTEGER NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS qrag_admin_sessions (
  token_hash TEXT PRIMARY KEY,
  token_version INTEGER NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS qrag_admin_sessions_expires_at_idx
  ON qrag_admin_sessions (expires_at);
