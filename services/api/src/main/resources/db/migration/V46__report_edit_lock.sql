-- One writer per report: whoever is editing holds a short lease on the study's report, renewed by their editor
-- while they work. A lease that is not renewed runs out by itself, so a closed or crashed program blocks nobody.
CREATE TABLE report_locks (
    study_id   UUID        PRIMARY KEY REFERENCES studies (id) ON DELETE CASCADE,
    user_id    UUID        NOT NULL    REFERENCES users (id)   ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL
);

-- Counts the saved versions of a report, so a save or signature made from an out-of-date copy can be refused.
ALTER TABLE reports ADD COLUMN revision BIGINT NOT NULL DEFAULT 1;
