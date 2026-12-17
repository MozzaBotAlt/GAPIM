CREATE TABLE IF NOT EXISTS mrsm_institutions (
  slug TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  short_name TEXT NOT NULL,
  region TEXT,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'suspended')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT mrsm_institution_slug_format
    CHECK (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$')
);

CREATE TABLE IF NOT EXISTS mrsm_complaints (
  id UUID PRIMARY KEY,
  reference TEXT UNIQUE NOT NULL,
  institution_slug TEXT NOT NULL
    REFERENCES mrsm_institutions(slug) ON UPDATE CASCADE,
  idempotency_key TEXT UNIQUE NOT NULL,
  status TEXT NOT NULL DEFAULT 'new'
    CHECK (status IN ('new', 'in_progress', 'resolved')),
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS mrsm_complaints_institution_created_idx
  ON mrsm_complaints (institution_slug, created_at DESC);
CREATE INDEX IF NOT EXISTS mrsm_complaints_institution_status_idx
  ON mrsm_complaints (institution_slug, status, created_at DESC);
CREATE INDEX IF NOT EXISTS mrsm_complaints_payload_idx
  ON mrsm_complaints USING GIN (payload);

CREATE TABLE IF NOT EXISTS mrsm_complaint_private (
  complaint_id UUID PRIMARY KEY
    REFERENCES mrsm_complaints(id),
  reporter JSONB NOT NULL
);

CREATE TABLE IF NOT EXISTS mrsm_complaint_events (
  id BIGSERIAL PRIMARY KEY,
  complaint_id UUID NOT NULL
    REFERENCES mrsm_complaints(id),
  event_type TEXT NOT NULL,
  actor_role TEXT NOT NULL
    CHECK (actor_role IN ('public', 'staff', 'admin')),
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS mrsm_complaint_events_complaint_idx
  ON mrsm_complaint_events (complaint_id, id);

CREATE TABLE IF NOT EXISTS mrsm_complaint_credentials (
  role TEXT PRIMARY KEY CHECK (role IN ('staff', 'admin')),
  access_code_hash TEXT NOT NULL,
  token_version INTEGER NOT NULL DEFAULT 1,
  rotated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS mrsm_complaint_audit (
  id BIGSERIAL PRIMARY KEY,
  actor_role TEXT NOT NULL CHECK (actor_role IN ('staff', 'admin')),
  complaint_id UUID,
  action TEXT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS mrsm_complaint_audit_created_idx
  ON mrsm_complaint_audit (id DESC);
