-- V8: Add ML_ENGINEER role, seed ml_engineer user, seed an APPROVED model
--
-- ML_ENGINEER was referenced in @PreAuthorize annotations throughout Phase 3
-- but was never inserted into the roles table. This migration adds it and
-- creates a default ml_engineer dev user. It also seeds an APPROVED model
-- version so that analysis jobs can be triggered immediately on a fresh DB.
--
-- Change ALL passwords before any real deployment.

-- ── ML_ENGINEER role ────────────────────────────────────────────────────────
INSERT INTO roles (name) VALUES ('ML_ENGINEER') ON CONFLICT DO NOTHING;

-- ── Default ml_engineer dev user (password: MlEngineer@MNH2024!) ───────────
INSERT INTO users (id, username, email, password_hash, is_active, must_change_password)
VALUES (
    '00000000-0000-0000-0000-000000000004',
    'ml_engineer',
    'ml.engineer@mnh.go.tz',
    '$2b$12$R0TZWLggNFleHHFwwXySMu.vdiP.jdqcgROjsEHWTrcVy5Pqr40Fq',
    true,
    false
) ON CONFLICT DO NOTHING;

INSERT INTO user_roles (user_id, role_id)
SELECT u.id, r.id
FROM users u
JOIN roles r ON r.name = 'ML_ENGINEER'
WHERE u.id = '00000000-0000-0000-0000-000000000004'::uuid
ON CONFLICT DO NOTHING;

-- ── Seed an APPROVED model version for immediate testing ────────────────────
-- This represents the initial MONAI brain-tumour segmentation model.
-- The inference service stub (segmentation.py) is not yet implemented
-- (blocked on T3-01 clinical model selection), but the registry entry
-- and analysis job pipeline infrastructure are production-ready.
INSERT INTO model_versions (id, name, version, description, status, created_by, approved_by)
VALUES (
    '00000000-0000-0000-0001-000000000001',
    'brain-tumour-seg',
    '1.0.0',
    'MONAI UNETR — brain tumour segmentation (axial T1 contrast). '
    || 'Advisory only: all regions require radiologist confirmation.',
    'APPROVED',
    '00000000-0000-0000-0000-000000000004',  -- created by ml_engineer
    '00000000-0000-0000-0000-000000000001'   -- approved by admin
) ON CONFLICT DO NOTHING;
