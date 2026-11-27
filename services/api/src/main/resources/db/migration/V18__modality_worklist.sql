-- V18: Modality Worklist (MWL).
--
-- One row per scheduled examination. The API is the source of truth; a background
-- job publishes SCHEDULED rows to the Orthanc worklist server (scanners query it with
-- DICOM C-FIND), closes them when the matching study arrives, and withdraws cancelled
-- or expired ones. Each row carries a StudyInstanceUID and accession number chosen
-- here, so the arriving study is matched to its order exactly.

CREATE SEQUENCE worklist_accession_seq;

CREATE TABLE worklist_entries (
    id                    UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    source                VARCHAR(10)  NOT NULL CHECK (source IN ('MANUAL', 'HIS', 'FHIR')),
    source_order_id       VARCHAR(200),                       -- id in the source system
    accession_number      VARCHAR(16)  NOT NULL UNIQUE,      -- DICOM SH: max 16 chars
    study_instance_uid    VARCHAR(64)  NOT NULL UNIQUE,      -- DICOM UI: max 64 chars
    patient_id            VARCHAR(64)  NOT NULL,
    patient_name          VARCHAR(255) NOT NULL,              -- DICOM PN, e.g. JUMA^ASHA
    patient_birth_date    DATE,
    patient_sex           CHAR(1)      CHECK (patient_sex IN ('M', 'F', 'O')),
    modality              VARCHAR(16)  NOT NULL,
    station_aet           VARCHAR(16),                        -- null = any scanner of the modality
    scheduled_start       TIMESTAMPTZ  NOT NULL,
    procedure_description VARCHAR(255) NOT NULL,
    referring_physician   VARCHAR(255),
    priority              VARCHAR(10)  NOT NULL DEFAULT 'ROUTINE'
                          CHECK (priority IN ('STAT', 'URGENT', 'ROUTINE')),
    status                VARCHAR(12)  NOT NULL DEFAULT 'SCHEDULED'
                          CHECK (status IN ('SCHEDULED', 'PUBLISHED', 'COMPLETED', 'CANCELLED', 'EXPIRED')),
    orthanc_worklist_id   VARCHAR(64),                        -- set while published on Orthanc
    study_id              UUID         REFERENCES studies(id) ON DELETE SET NULL,
    created_by            UUID         REFERENCES users(id),
    created_at            TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at            TIMESTAMPTZ  NOT NULL DEFAULT now(),
    completed_at          TIMESTAMPTZ,
    cancel_reason         TEXT,
    last_error            TEXT,                               -- last publish/withdraw failure
    CONSTRAINT worklist_entries_source_order_uq UNIQUE (source, source_order_id)
);

CREATE INDEX idx_worklist_entries_status_start ON worklist_entries (status, scheduled_start);
CREATE INDEX idx_worklist_entries_patient      ON worklist_entries (patient_id);
