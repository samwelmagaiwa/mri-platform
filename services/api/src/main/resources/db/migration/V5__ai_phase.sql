-- V5: AI Phase — model versioning, analysis jobs, and suggested regions (Phase 3)

-- ── Model versions (T3-02) ──────────────────────────────────────────────────
-- Tracks MONAI model lifecycle: CANDIDATE → APPROVED → RETIRED.
-- Only APPROVED models may be used in inference.
CREATE TABLE model_versions (
    id           UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    name         VARCHAR(100) NOT NULL,
    version      VARCHAR(50)  NOT NULL,
    description  TEXT,
    status       VARCHAR(20)  NOT NULL DEFAULT 'CANDIDATE'
                     CHECK (status IN ('CANDIDATE', 'APPROVED', 'RETIRED')),
    created_by   UUID         NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    approved_by  UUID         REFERENCES users(id) ON DELETE RESTRICT,
    created_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
    UNIQUE (name, version)
);

CREATE INDEX idx_model_versions_status ON model_versions (status);

-- ── Analysis jobs (T3-04) ────────────────────────────────────────────────────
-- One job per inference run. Linked to the model version used (T3-12).
CREATE TABLE analysis_jobs (
    id                UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    study_id          UUID         NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
    model_version_id  UUID         NOT NULL REFERENCES model_versions(id) ON DELETE RESTRICT,
    inference_job_id  VARCHAR(64),
    status            VARCHAR(20)  NOT NULL DEFAULT 'QUEUED'
                          CHECK (status IN ('QUEUED', 'RUNNING', 'DONE', 'FAILED_RETRYABLE', 'FAILED')),
    attempt_count     SMALLINT     NOT NULL DEFAULT 0,
    requested_by      UUID         NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    requested_at      TIMESTAMPTZ  NOT NULL DEFAULT now(),
    completed_at      TIMESTAMPTZ,
    error_message     TEXT
);

CREATE INDEX idx_analysis_jobs_study  ON analysis_jobs (study_id);
CREATE INDEX idx_analysis_jobs_status ON analysis_jobs (status);

-- ── Suggested regions (T3-06) ────────────────────────────────────────────────
-- Radiologist reviews each region: ACCEPTED, EDITED, or REJECTED (T3-08).
-- Advisory only — does not modify the signed report (T3-10).
CREATE TABLE suggested_regions (
    id               UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    analysis_job_id  UUID         NOT NULL REFERENCES analysis_jobs(id) ON DELETE CASCADE,
    label            VARCHAR(100) NOT NULL,
    confidence       NUMERIC(5,4) NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
    geometry         JSONB        NOT NULL,
    review_status    VARCHAR(20)  NOT NULL DEFAULT 'PENDING'
                         CHECK (review_status IN ('PENDING', 'ACCEPTED', 'EDITED', 'REJECTED')),
    reviewed_by      UUID         REFERENCES users(id) ON DELETE RESTRICT,
    reviewed_at      TIMESTAMPTZ,
    edited_geometry  JSONB,
    created_at       TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE INDEX idx_suggested_regions_job    ON suggested_regions (analysis_job_id);
CREATE INDEX idx_suggested_regions_review ON suggested_regions (review_status);
