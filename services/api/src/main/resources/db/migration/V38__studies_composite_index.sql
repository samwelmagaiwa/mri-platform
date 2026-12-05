-- T-Perf: composite index on studies (status, received_at DESC).
--
-- The main worklist query filters by status and sorts by received_at. Without this
-- index Postgres does a sequential scan of the whole studies table on every page load.
-- With 50+ concurrent users each refreshing every 30 s the scan dominates I/O.
--
-- Index type: B-tree with DESC on received_at matches ORDER BY received_at DESC without
-- an extra sort step. The status column goes first because it is the equality predicate
-- (high selectivity when filtering to one or two statuses).
--
-- IF NOT EXISTS: safe to apply even if the DBA created this manually beforehand.
CREATE INDEX IF NOT EXISTS idx_studies_status_received_at
    ON studies (status, received_at DESC);

-- Secondary index: common admin query — full worklist ordered by received_at only
-- (no status filter). Keeps the pagination step fast when the admin selects "All".
CREATE INDEX IF NOT EXISTS idx_studies_received_at
    ON studies (received_at DESC);
