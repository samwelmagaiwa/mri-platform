-- V15: Research exports become real, downloadable de-identified datasets.
--
-- V14 created the request/approval table only; nothing produced data. Approval now
-- starts a background job that de-identifies every instance through Orthanc's
-- anonymiser and writes one ZIP per request on the API's export volume.
--
--   PENDING → (admin) APPROVED → EXPORTING → EXPORTED
--                     REJECTED              ↘ FAILED → (admin retry) → EXPORTING

ALTER TABLE research_export_requests
    ADD COLUMN title            VARCHAR(160),
    ADD COLUMN criteria         TEXT,
    ADD COLUMN review_comment   TEXT,
    ADD COLUMN error_message    TEXT,
    ADD COLUMN exported_at      TIMESTAMPTZ,
    ADD COLUMN instance_count   INTEGER,
    ADD COLUMN file_size_bytes  BIGINT;

-- Requests created before V15 have no title: use the start of the purpose text.
UPDATE research_export_requests SET title = left(purpose, 160) WHERE title IS NULL;
ALTER TABLE research_export_requests ALTER COLUMN title SET NOT NULL;

ALTER TABLE research_export_requests DROP CONSTRAINT IF EXISTS research_export_requests_status_check;
ALTER TABLE research_export_requests ADD CONSTRAINT research_export_requests_status_check
    CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'EXPORTING', 'EXPORTED', 'FAILED'));

CREATE INDEX IF NOT EXISTS idx_research_exports_status ON research_export_requests (status);
