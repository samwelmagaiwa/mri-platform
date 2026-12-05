-- T3-05: exponential back-off between AI inference retries.
-- next_retry_at: when the job is next eligible for resubmission.
-- NULL means immediately retryable (pre-migration rows and first failures).
ALTER TABLE analysis_jobs ADD COLUMN next_retry_at TIMESTAMPTZ;
