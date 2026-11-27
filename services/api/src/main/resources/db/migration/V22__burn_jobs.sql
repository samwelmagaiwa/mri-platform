-- V22: Patient disc burning (CD/DVD with DICOMDIR, README and optional viewer).
--
-- One row per burn. A drive burns one disc at a time: the partial unique index makes a
-- second active job on the same drive impossible, even under concurrent requests.
-- Stages: QUEUED -> PREPARING -> WRITING -> VERIFYING -> DONE, or FAILED / CANCELLED.

CREATE TABLE burn_jobs (
    id                UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    study_id          UUID         NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
    drive             VARCHAR(64)  NOT NULL,                 -- configured drive id, e.g. /dev/sr0
    media             VARCHAR(8)   NOT NULL CHECK (media IN ('CD', 'DVD')),
    status            VARCHAR(12)  NOT NULL DEFAULT 'QUEUED'
                      CHECK (status IN ('QUEUED', 'PREPARING', 'WRITING', 'VERIFYING',
                                        'DONE', 'FAILED', 'CANCELLED')),
    progress          INTEGER      NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
    simulated         BOOLEAN      NOT NULL,                 -- true = no physical disc was written
    volume_id         VARCHAR(32),
    disc_bytes        BIGINT,                                -- space used on the disc
    file_count        INTEGER,
    cancel_requested  BOOLEAN      NOT NULL DEFAULT false,
    error_message     TEXT,
    requested_by      UUID         NOT NULL REFERENCES users(id),
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT now(),
    finished_at       TIMESTAMPTZ
);

CREATE UNIQUE INDEX uq_burn_jobs_active_drive ON burn_jobs (drive)
    WHERE status IN ('QUEUED', 'PREPARING', 'WRITING', 'VERIFYING');
CREATE INDEX idx_burn_jobs_study ON burn_jobs (study_id, created_at DESC);
