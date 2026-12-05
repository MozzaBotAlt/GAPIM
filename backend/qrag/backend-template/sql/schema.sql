CREATE TABLE IF NOT EXISTS artworks (
  barcode_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title VARCHAR(160) NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  artist VARCHAR(160),
  year VARCHAR(32),
  medium VARCHAR(160),
  image_url TEXT NOT NULL,
  image_public_id TEXT NOT NULL,
  accent VARCHAR(32),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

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
