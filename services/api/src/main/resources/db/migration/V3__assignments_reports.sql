-- V3: Radiologist workflow — assignments, reports, and addenda

-- ── Assignments ──────────────────────────────────────────────────────────────
CREATE TABLE assignments (
    id              UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    study_id        UUID         NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
    assigned_to     UUID         NOT NULL REFERENCES users(id)   ON DELETE RESTRICT,
    assigned_by     UUID         NOT NULL REFERENCES users(id)   ON DELETE RESTRICT,
    assigned_at     TIMESTAMPTZ  NOT NULL DEFAULT now(),
    due_at          TIMESTAMPTZ,
    is_active       BOOLEAN      NOT NULL DEFAULT true,
    notes           VARCHAR(500)
);

-- Only one active assignment per study at any time
CREATE UNIQUE INDEX idx_assignments_one_active ON assignments (study_id) WHERE is_active = true;
CREATE INDEX idx_assignments_to              ON assignments (assigned_to);
CREATE INDEX idx_assignments_by              ON assignments (assigned_by);

-- ── Reports ──────────────────────────────────────────────────────────────────
CREATE TABLE reports (
    id              UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    study_id        UUID         NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
    author_id       UUID         NOT NULL REFERENCES users(id)   ON DELETE RESTRICT,
    status          VARCHAR(20)  NOT NULL DEFAULT 'DRAFT',       -- DRAFT | SIGNED
    content         TEXT         NOT NULL DEFAULT '',
    impression      TEXT,                                         -- conclusion / summary section
    signed_at       TIMESTAMPTZ,
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX idx_reports_one_per_study ON reports (study_id);
CREATE INDEX idx_reports_author              ON reports (author_id);
CREATE INDEX idx_reports_status              ON reports (status);

-- DB-level guard: content of a SIGNED report is immutable (FR-034 compliance)
CREATE OR REPLACE FUNCTION prevent_signed_report_edit()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.status = 'SIGNED' AND TG_OP = 'UPDATE' THEN
        IF NEW.content != OLD.content
            OR NEW.impression IS DISTINCT FROM OLD.impression THEN
            RAISE EXCEPTION 'Signed report id=% cannot be edited', OLD.id;
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_no_edit_signed_report
    BEFORE UPDATE ON reports
    FOR EACH ROW EXECUTE FUNCTION prevent_signed_report_edit();

-- ── Report Addenda ───────────────────────────────────────────────────────────
CREATE TABLE report_addenda (
    id              UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    report_id       UUID         NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
    author_id       UUID         NOT NULL REFERENCES users(id)   ON DELETE RESTRICT,
    content         TEXT         NOT NULL,
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE INDEX idx_addenda_report ON report_addenda (report_id);
