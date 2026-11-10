-- V4: Force-password-change, DICOM StudyInstanceUID, FHIR integration, clinician access control

-- ── T1-06: Force password change on first login ─────────────────────────────
ALTER TABLE users ADD COLUMN must_change_password BOOLEAN NOT NULL DEFAULT false;

-- ── T1-14: DICOM StudyInstanceUID for OHIF viewer ───────────────────────────
ALTER TABLE studies ADD COLUMN study_instance_uid VARCHAR(128);
CREATE INDEX idx_studies_dicom_uid ON studies (study_instance_uid)
    WHERE study_instance_uid IS NOT NULL;

-- ── T2-17/T2-18: FHIR integration tracking ──────────────────────────────────
ALTER TABLE studies ADD COLUMN fhir_synced_at TIMESTAMPTZ;
ALTER TABLE studies ADD COLUMN fhir_available BOOLEAN NOT NULL DEFAULT false;

-- ── T2-10: Clinician role and patient-scoped access control ─────────────────
INSERT INTO roles (name) VALUES ('CLINICIAN') ON CONFLICT DO NOTHING;

CREATE TABLE clinician_patient_access (
    id             UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    clinician_id   UUID         NOT NULL REFERENCES users(id)   ON DELETE CASCADE,
    patient_id     VARCHAR(100) NOT NULL,
    granted_by     UUID         NOT NULL REFERENCES users(id)   ON DELETE RESTRICT,
    granted_at     TIMESTAMPTZ  NOT NULL DEFAULT now(),
    UNIQUE (clinician_id, patient_id)
);

CREATE INDEX idx_clinician_patient ON clinician_patient_access (clinician_id);
