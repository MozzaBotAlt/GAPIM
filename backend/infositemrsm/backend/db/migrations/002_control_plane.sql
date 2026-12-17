ALTER TABLE client_apps
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 1;

ALTER TABLE client_apps
  ALTER COLUMN admin_password_hash DROP NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'client_apps_status_check'
      AND conrelid = 'client_apps'::regclass
  ) THEN
    ALTER TABLE client_apps
      ADD CONSTRAINT client_apps_status_check
      CHECK (status IN ('active', 'suspended', 'terminated'));
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS infositemrsm_owner_credentials (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  access_code_hash TEXT NOT NULL,
  token_version INTEGER NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS client_devices (
  client_key TEXT NOT NULL
    REFERENCES client_apps(client_key) ON DELETE CASCADE,
  device_id UUID NOT NULL,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (client_key, device_id)
);

CREATE INDEX IF NOT EXISTS client_devices_last_seen_idx
  ON client_devices (last_seen_at);

CREATE TABLE IF NOT EXISTS infositemrsm_control_audit (
  id BIGSERIAL PRIMARY KEY,
  actor_type TEXT NOT NULL CHECK (actor_type IN ('owner', 'tenant_manager')),
  actor_client_key TEXT,
  action TEXT NOT NULL,
  subject_client_key TEXT,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS infositemrsm_control_audit_created_idx
  ON infositemrsm_control_audit (id DESC);

CREATE OR REPLACE FUNCTION prevent_infositemrsm_audit_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'InfoSiteMRSM audit records are append-only.';
  RETURN OLD;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_trigger
    WHERE tgname = 'infositemrsm_control_audit_append_only'
      AND tgrelid = 'infositemrsm_control_audit'::regclass
      AND NOT tgisinternal
  ) THEN
    EXECUTE 'CREATE TRIGGER infositemrsm_control_audit_append_only
      BEFORE UPDATE OR DELETE ON infositemrsm_control_audit
      FOR EACH ROW EXECUTE FUNCTION prevent_infositemrsm_audit_mutation()';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM pg_trigger
    WHERE tgname = 'infositemrsm_control_audit_no_truncate'
      AND tgrelid = 'infositemrsm_control_audit'::regclass
      AND NOT tgisinternal
  ) THEN
    EXECUTE 'CREATE TRIGGER infositemrsm_control_audit_no_truncate
      BEFORE TRUNCATE ON infositemrsm_control_audit
      FOR EACH STATEMENT EXECUTE FUNCTION prevent_infositemrsm_audit_mutation()';
  END IF;
END
$$;
