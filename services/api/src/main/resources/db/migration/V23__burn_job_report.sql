-- V23: The signed radiology report goes on the patient disc as REPORT.PDF.
-- A disc without the report is only burned when the operator explicitly confirms it.

ALTER TABLE burn_jobs
    ADD COLUMN report_included          BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN without_report_confirmed BOOLEAN NOT NULL DEFAULT false;
