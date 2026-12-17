CREATE TABLE IF NOT EXISTS tenant_token_versions (
  client_key TEXT PRIMARY KEY,
  last_version INTEGER NOT NULL CHECK (last_version > 0)
);

INSERT INTO tenant_token_versions (client_key, last_version)
SELECT client_key, token_version FROM client_apps
ON CONFLICT (client_key) DO UPDATE
SET last_version = GREATEST(tenant_token_versions.last_version, EXCLUDED.last_version);

CREATE OR REPLACE FUNCTION maintain_mosque_token_version()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO tenant_token_versions (client_key, last_version)
    VALUES (NEW.client_key, 1)
    ON CONFLICT (client_key) DO UPDATE
      SET last_version = tenant_token_versions.last_version + 1
    RETURNING last_version INTO NEW.token_version;
  ELSIF NEW.token_version <> OLD.token_version THEN
    UPDATE tenant_token_versions
    SET last_version = NEW.token_version
    WHERE client_key = NEW.client_key;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS mosque_token_version_insert ON client_apps;
CREATE TRIGGER mosque_token_version_insert
  BEFORE INSERT ON client_apps
  FOR EACH ROW EXECUTE FUNCTION maintain_mosque_token_version();

DROP TRIGGER IF EXISTS mosque_token_version_update ON client_apps;
CREATE TRIGGER mosque_token_version_update
  BEFORE UPDATE OF token_version ON client_apps
  FOR EACH ROW EXECUTE FUNCTION maintain_mosque_token_version();
