-- V21: Critical results communication (closed loop, ACR practice parameter).
--
-- A radiologist flags a finding that needs urgent action. The referring clinician is
-- notified and must acknowledge (single-use link, or the radiologist documents a phone
-- call with read-back). Unacknowledged results escalate repeatedly until someone does.
-- Every step is kept in critical_result_events as the communication record.

CREATE TABLE critical_results (
    id                     UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    study_id               UUID         NOT NULL REFERENCES studies(id),
    severity               VARCHAR(12)  NOT NULL CHECK (severity IN ('CRITICAL', 'URGENT', 'UNEXPECTED')),
    finding                TEXT         NOT NULL,
    recipient_name         VARCHAR(255) NOT NULL,
    recipient_email        VARCHAR(255),
    recipient_phone        VARCHAR(40),
    status                 VARCHAR(12)  NOT NULL DEFAULT 'OPEN'
                           CHECK (status IN ('OPEN', 'ACKNOWLEDGED', 'CANCELLED')),
    flagged_by             UUID         NOT NULL REFERENCES users(id),
    flagged_at             TIMESTAMPTZ  NOT NULL DEFAULT now(),
    ack_due_at             TIMESTAMPTZ  NOT NULL,             -- severity target
    ack_token_hash         CHAR(64),                          -- SHA-256 of the link token
    ack_token_expires_at   TIMESTAMPTZ,
    acknowledged_at        TIMESTAMPTZ,
    acknowledged_by_name   VARCHAR(255),
    acknowledged_method    VARCHAR(10)  CHECK (acknowledged_method IN ('LINK', 'VERBAL')),
    escalation_level       SMALLINT     NOT NULL DEFAULT 0,
    next_escalation_at     TIMESTAMPTZ,
    cancel_reason          TEXT
);

CREATE INDEX idx_critical_results_open ON critical_results (status, next_escalation_at);
CREATE INDEX idx_critical_results_study ON critical_results (study_id);
CREATE UNIQUE INDEX idx_critical_results_token ON critical_results (ack_token_hash)
    WHERE ack_token_hash IS NOT NULL;

CREATE TABLE critical_result_events (
    id                  UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    critical_result_id  UUID         NOT NULL REFERENCES critical_results(id) ON DELETE CASCADE,
    event_type          VARCHAR(20)  NOT NULL,   -- FLAGGED, NOTIFIED, NOT_NOTIFIED, ESCALATED, ACKNOWLEDGED, CANCELLED
    detail              TEXT,
    actor_user_id       UUID         REFERENCES users(id),
    actor_name          VARCHAR(255),            -- for clinicians acknowledging by link (no account)
    occurred_at         TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE INDEX idx_critical_result_events_result ON critical_result_events (critical_result_id, occurred_at);
