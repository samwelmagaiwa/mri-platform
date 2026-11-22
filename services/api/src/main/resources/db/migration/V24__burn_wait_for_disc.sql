-- V24: Burn jobs can wait for the operator to insert a blank disc (WAITING_FOR_DISC),
-- with the prompt shown in the dialog ("Insert a blank DVD — 1.3 GB needed").

ALTER TABLE burn_jobs ALTER COLUMN status TYPE VARCHAR(20);
ALTER TABLE burn_jobs DROP CONSTRAINT burn_jobs_status_check;
ALTER TABLE burn_jobs ADD CONSTRAINT burn_jobs_status_check
    CHECK (status IN ('QUEUED', 'PREPARING', 'WAITING_FOR_DISC', 'WRITING', 'VERIFYING',
                      'DONE', 'FAILED', 'CANCELLED'));

DROP INDEX uq_burn_jobs_active_drive;
CREATE UNIQUE INDEX uq_burn_jobs_active_drive ON burn_jobs (drive)
    WHERE status IN ('QUEUED', 'PREPARING', 'WAITING_FOR_DISC', 'WRITING', 'VERIFYING');

ALTER TABLE burn_jobs ADD COLUMN operator_prompt TEXT;
