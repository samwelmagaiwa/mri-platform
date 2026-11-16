-- ── Phase 1: Priority triage ────────────────────────────────────────────────
ALTER TABLE studies
  ADD COLUMN priority VARCHAR(10) NOT NULL DEFAULT 'ROUTINE'
    CHECK (priority IN ('STAT','URGENT','ROUTINE'));

CREATE INDEX idx_studies_priority ON studies(priority);

-- ── Phase 2: Report templates ────────────────────────────────────────────────
CREATE TABLE report_templates (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  name        VARCHAR(120) NOT NULL,
  modality    VARCHAR(20),
  body        TEXT         NOT NULL,
  created_by  UUID         REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE INDEX idx_report_templates_modality ON report_templates(modality);

-- ── Phase 3: Share links ─────────────────────────────────────────────────────
CREATE TABLE study_share_links (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  study_id    UUID        NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
  token_hash  VARCHAR(64) NOT NULL UNIQUE,  -- SHA-256 hex of raw token
  created_by  UUID        REFERENCES users(id) ON DELETE SET NULL,
  expires_at  TIMESTAMPTZ NOT NULL,
  revoked_at  TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_share_links_study   ON study_share_links(study_id);
CREATE INDEX idx_share_links_expires ON study_share_links(expires_at);

-- ── Phase 1: C-STORE send jobs ───────────────────────────────────────────────
CREATE TABLE study_send_jobs (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  study_id        UUID        NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
  node_name       VARCHAR(100) NOT NULL,
  status          VARCHAR(20)  NOT NULL DEFAULT 'PENDING'
                    CHECK (status IN ('PENDING','IN_PROGRESS','DONE','FAILED')),
  error_message   TEXT,
  initiated_by    UUID        REFERENCES users(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at    TIMESTAMPTZ
);

CREATE INDEX idx_send_jobs_study  ON study_send_jobs(study_id);
CREATE INDEX idx_send_jobs_status ON study_send_jobs(status);

-- ── Phase 3: Email notification preferences ───────────────────────────────────
CREATE TABLE notification_preferences (
  user_id              UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  email_on_report_signed BOOLEAN NOT NULL DEFAULT true,
  email_on_stat_arrived  BOOLEAN NOT NULL DEFAULT true,
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ── Phase 5: Departments ─────────────────────────────────────────────────────
CREATE TABLE departments (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  name        VARCHAR(100) NOT NULL UNIQUE,
  code        VARCHAR(20)  NOT NULL UNIQUE,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT now()
);

ALTER TABLE users
  ADD COLUMN department_id UUID REFERENCES departments(id) ON DELETE SET NULL;

ALTER TABLE studies
  ADD COLUMN department_id UUID REFERENCES departments(id) ON DELETE SET NULL;

CREATE INDEX idx_studies_dept ON studies(department_id);

-- ── Phase 4: FHIR ServiceRequest orders ─────────────────────────────────────
CREATE TABLE fhir_orders (
  id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  fhir_request_id     VARCHAR(200) NOT NULL UNIQUE,
  accession_number    VARCHAR(100),
  patient_id          VARCHAR(100),
  patient_name        VARCHAR(255),
  modality            VARCHAR(20),
  priority            VARCHAR(20),
  requester           VARCHAR(255),
  clinical_notes      TEXT,
  status              VARCHAR(30) NOT NULL DEFAULT 'PENDING',
  study_id            UUID        REFERENCES studies(id) ON DELETE SET NULL,
  matched_at          TIMESTAMPTZ,
  received_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_fhir_orders_accession ON fhir_orders(accession_number);
CREATE INDEX idx_fhir_orders_status    ON fhir_orders(status);

-- ── Phase 5: AI job analytics additions ─────────────────────────────────────
ALTER TABLE analysis_jobs
  ADD COLUMN IF NOT EXISTS queued_at    TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS started_at   TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS finished_at  TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS accepted     BOOLEAN;

-- ── Phase 5: Soft-delete / retention on studies ──────────────────────────────
ALTER TABLE studies
  ADD COLUMN deleted_at    TIMESTAMPTZ,
  ADD COLUMN retain_until  DATE;

CREATE INDEX idx_studies_deleted ON studies(deleted_at) WHERE deleted_at IS NULL;

-- ── Phase 2: Research export requests ────────────────────────────────────────
CREATE TABLE research_export_requests (
  id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  requester_id UUID        REFERENCES users(id) ON DELETE SET NULL,
  study_ids    UUID[]      NOT NULL,
  purpose      TEXT        NOT NULL,
  status       VARCHAR(20) NOT NULL DEFAULT 'PENDING'
                 CHECK (status IN ('PENDING','APPROVED','REJECTED','EXPORTED')),
  reviewed_by  UUID        REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at  TIMESTAMPTZ,
  export_path  TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ── PDF columns on reports ───────────────────────────────────────────────────
ALTER TABLE reports
  ADD COLUMN pdf_version   INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN pdf_generated_at TIMESTAMPTZ;
