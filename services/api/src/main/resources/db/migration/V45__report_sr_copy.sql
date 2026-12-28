-- The DICOM SR that holds each signed report in the PACS, so a missing or outdated copy is written, and only once.
-- All NULL until a copy is known to be there.
ALTER TABLE reports
    ADD COLUMN sr_series_instance_uid VARCHAR(64),
    ADD COLUMN sr_sop_instance_uid    VARCHAR(64),
    ADD COLUMN sr_addendum_count      INTEGER,      -- addenda the stored SR holds
    ADD COLUMN sr_stored_at           TIMESTAMPTZ,
    ADD CONSTRAINT chk_reports_sr_whole_record CHECK (
        num_nulls(sr_series_instance_uid, sr_sop_instance_uid, sr_addendum_count, sr_stored_at) IN (0, 4));
