-- Peer review (double-read) workflow.
-- A second radiologist reviews an already-signed report and records agreement or disagreement.
CREATE TABLE peer_reviews (
    id              UUID        NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
    report_id       UUID        NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
    requested_by    UUID        NOT NULL REFERENCES users(id),
    assigned_to     UUID        REFERENCES users(id),
    status          VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    notes           TEXT,
    requested_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    completed_at    TIMESTAMPTZ,
    CONSTRAINT peer_reviews_status_chk CHECK (status IN ('PENDING','AGREED','DISAGREED')),
    CONSTRAINT peer_reviews_one_per_report UNIQUE (report_id)
);

CREATE INDEX idx_peer_reviews_assigned_to ON peer_reviews(assigned_to);
CREATE INDEX idx_peer_reviews_status      ON peer_reviews(status);

INSERT INTO feature_permissions (feature_key, role, allowed)
VALUES
  ('peer_review', 'ADMIN',         true),
  ('peer_review', 'RADIOLOGIST',   true),
  ('peer_review', 'RADIOLOGY_HOD', true),
  ('peer_review', 'TECHNICIAN',    false),
  ('peer_review', 'ML_ENGINEER',   false),
  ('peer_review', 'CLINICIAN',     false)
ON CONFLICT (feature_key, role) DO NOTHING;
