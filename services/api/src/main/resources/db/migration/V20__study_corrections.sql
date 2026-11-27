-- V20: Patient / study corrections (IHE IOCM-style traceability).
--
-- Every change to the identity of stored images — correcting the patient on a study,
-- merging two studies, splitting series off into a new study — is recorded here with
-- the values before and after, the reason, who did it and the Orthanc IDs involved,
-- so a wrong correction can be traced and reversed.

CREATE TABLE study_corrections (
    id                UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    study_id          UUID         NOT NULL REFERENCES studies(id),
    related_study_id  UUID         REFERENCES studies(id),      -- merge source / split result
    action            VARCHAR(20)  NOT NULL CHECK (action IN ('CORRECT_PATIENT', 'MERGE', 'SPLIT')),
    outcome           VARCHAR(10)  NOT NULL CHECK (outcome IN ('SUCCESS', 'FAILED')),
    before_values     JSONB        NOT NULL,
    after_values      JSONB        NOT NULL,
    reason            TEXT         NOT NULL,
    orthanc_old_id    VARCHAR(64),
    orthanc_new_id    VARCHAR(64),
    error_message     TEXT,
    performed_by      UUID         NOT NULL REFERENCES users(id),
    performed_at      TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE INDEX idx_study_corrections_study ON study_corrections (study_id, performed_at DESC);
