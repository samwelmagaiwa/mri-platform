-- V13: Access tokens for desktop DICOMweb clients (3D Slicer).
--
-- Slicer cannot log in through the web UI, and the 30-minute JWT is too short for
-- a reading session, so users mint a token that works ONLY on /api/v1/dicomweb/**.
--
--   * Personal tokens (study_uid IS NULL): named by the user, 1–90 days, read
--     access to every study plus STOW-RS (send an edited segmentation back).
--   * Launch tokens (study_uid set): minted by the viewer's "Open in 3D Slicer"
--     button, valid for one hour, read-only and limited to that single study.
--
-- Only the SHA-256 hash is stored; the token itself is shown to the user once.

CREATE TABLE dicomweb_tokens (
    id            UUID         PRIMARY KEY,
    user_id       UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name          VARCHAR(60)  NOT NULL,
    token_hash    VARCHAR(64)  NOT NULL UNIQUE,          -- hex SHA-256
    token_hint    VARCHAR(8)   NOT NULL,                 -- last characters, for recognition
    study_uid     VARCHAR(128),                          -- NULL = personal token
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT now(),
    expires_at    TIMESTAMPTZ  NOT NULL,
    last_used_at  TIMESTAMPTZ,
    revoked_at    TIMESTAMPTZ
);

CREATE INDEX idx_dicomweb_tokens_user ON dicomweb_tokens (user_id);
CREATE INDEX idx_dicomweb_tokens_expires ON dicomweb_tokens (expires_at);
