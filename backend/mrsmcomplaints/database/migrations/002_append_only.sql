CREATE OR REPLACE FUNCTION prevent_mrsm_complaint_history_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'MRSM complaint history and audit records are append-only.';
  RETURN OLD;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'mrsm_complaint_events_append_only'
      AND tgrelid = 'mrsm_complaint_events'::regclass
      AND NOT tgisinternal
  ) THEN
    EXECUTE 'CREATE TRIGGER mrsm_complaint_events_append_only
      BEFORE UPDATE OR DELETE ON mrsm_complaint_events
      FOR EACH ROW EXECUTE FUNCTION prevent_mrsm_complaint_history_mutation()';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'mrsm_complaint_events_no_truncate'
      AND tgrelid = 'mrsm_complaint_events'::regclass
      AND NOT tgisinternal
  ) THEN
    EXECUTE 'CREATE TRIGGER mrsm_complaint_events_no_truncate
      BEFORE TRUNCATE ON mrsm_complaint_events
      FOR EACH STATEMENT EXECUTE FUNCTION prevent_mrsm_complaint_history_mutation()';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'mrsm_complaint_audit_append_only'
      AND tgrelid = 'mrsm_complaint_audit'::regclass
      AND NOT tgisinternal
  ) THEN
    EXECUTE 'CREATE TRIGGER mrsm_complaint_audit_append_only
      BEFORE UPDATE OR DELETE ON mrsm_complaint_audit
      FOR EACH ROW EXECUTE FUNCTION prevent_mrsm_complaint_history_mutation()';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'mrsm_complaint_audit_no_truncate'
      AND tgrelid = 'mrsm_complaint_audit'::regclass
      AND NOT tgisinternal
  ) THEN
    EXECUTE 'CREATE TRIGGER mrsm_complaint_audit_no_truncate
      BEFORE TRUNCATE ON mrsm_complaint_audit
      FOR EACH STATEMENT EXECUTE FUNCTION prevent_mrsm_complaint_history_mutation()';
  END IF;
END
$$;
