-- V43: When the "STAT Study Arrived" e-mail for a study was queued. It is set at most once per study, by a
-- conditional update, so a study is announced once even when two threads identify it at the same time.
ALTER TABLE studies ADD COLUMN stat_notified_at TIMESTAMPTZ;
