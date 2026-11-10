-- V2: MRI studies and series ingested from Orthanc PACS
-- Studies are created by the StableStudy webhook or manually by a technician.

CREATE TABLE studies (
    id               UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    orthanc_id       VARCHAR(64)  NOT NULL UNIQUE,
    patient_id       VARCHAR(100),
    patient_name     VARCHAR(255),
    study_date       DATE,
    description      VARCHAR(255),
    accession_number VARCHAR(100),
    modality         VARCHAR(20),
    status           VARCHAR(30)  NOT NULL DEFAULT 'RECEIVED',
    series_count     SMALLINT     NOT NULL DEFAULT 0,
    image_count      INT          NOT NULL DEFAULT 0,
    received_at      TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE INDEX idx_studies_status   ON studies (status);
CREATE INDEX idx_studies_received ON studies (received_at DESC);
CREATE INDEX idx_studies_patient  ON studies (lower(patient_id));
CREATE INDEX idx_studies_modality ON studies (modality);

-- ── Series ──────────────────────────────────────────────────────────────────
CREATE TABLE series (
    id               UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    study_id         UUID         NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
    orthanc_id       VARCHAR(64)  NOT NULL UNIQUE,
    series_number    SMALLINT,
    description      VARCHAR(255),
    modality         VARCHAR(20),
    image_count      SMALLINT     NOT NULL DEFAULT 0,
    created_at       TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE INDEX idx_series_study ON series (study_id);
