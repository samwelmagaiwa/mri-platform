-- V1: Authentication and audit foundation
-- All application-level SQL uses JPA / Spring Data — this file only manages schema.

-- ── Users ──────────────────────────────────────────────────────────────────────
CREATE TABLE users (
    id              UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
    username        VARCHAR(50)   NOT NULL,
    email           VARCHAR(255)  NOT NULL,
    password_hash   VARCHAR(255)  NOT NULL,
    is_active       BOOLEAN       NOT NULL DEFAULT true,
    failed_login_attempts SMALLINT NOT NULL DEFAULT 0,
    locked_until    TIMESTAMPTZ,
    created_at      TIMESTAMPTZ   NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ   NOT NULL DEFAULT now()
);

-- Case-insensitive unique indexes prevent username/email enumeration via case variants
CREATE UNIQUE INDEX idx_users_username ON users (lower(username));
CREATE UNIQUE INDEX idx_users_email    ON users (lower(email));

-- ── Roles ───────────────────────────────────────────────────────────────────────
CREATE TABLE roles (
    id   SMALLINT    PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
    name VARCHAR(30) NOT NULL UNIQUE
);

INSERT INTO roles (name) VALUES ('ADMIN'), ('RADIOLOGIST'), ('TECHNICIAN');

-- ── User ↔ Role junction ────────────────────────────────────────────────────────
CREATE TABLE user_roles (
    user_id    UUID      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role_id    SMALLINT  NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
    granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, role_id)
);

-- ── Append-only audit log ───────────────────────────────────────────────────────
-- Application DB user has INSERT only — no UPDATE/DELETE (enforced at grant level)
CREATE TABLE audit_log (
    id            BIGINT       PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
    user_id       UUID         REFERENCES users(id) ON DELETE SET NULL,
    action        VARCHAR(100) NOT NULL,
    resource_type VARCHAR(50),
    resource_id   VARCHAR(100),
    ip_address    INET,
    user_agent    VARCHAR(500),
    outcome       VARCHAR(20)  NOT NULL DEFAULT 'SUCCESS',
    details       JSONB,
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE INDEX idx_audit_user_time   ON audit_log (user_id, created_at DESC);
CREATE INDEX idx_audit_action_time ON audit_log (action,  created_at DESC);

-- ── Auto-update updated_at ──────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$;

CREATE TRIGGER users_set_updated_at
    BEFORE UPDATE ON users
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
