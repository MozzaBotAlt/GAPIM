CREATE TABLE IF NOT EXISTS client_apps (
  id SERIAL PRIMARY KEY,
  client_key TEXT UNIQUE NOT NULL,
  folder_path TEXT UNIQUE NOT NULL,
  access_code TEXT UNIQUE NOT NULL,
  admin_password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  CONSTRAINT client_apps_key_format CHECK (client_key ~ '^[a-z0-9][a-z0-9-]*$'),
  CONSTRAINT client_apps_folder_matches_key CHECK (
    folder_path = '/clients/' || client_key || '/'
  )
);

CREATE TABLE IF NOT EXISTS client_content (
  client_key TEXT PRIMARY KEY
    REFERENCES client_apps(client_key) ON DELETE CASCADE,
  payload JSONB NOT NULL DEFAULT '{"slides":[],"events":[],"settings":{}}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS client_content_tenant_updated_idx
  ON client_content (client_key, updated_at DESC);
