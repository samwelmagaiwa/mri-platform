-- Hospital policy settings that admins change on the System Settings page (key/value).
-- A row exists only for a setting an admin has changed; otherwise the default from .env /
-- application.yml applies. Infrastructure and secrets stay in .env.
CREATE TABLE system_settings (
    setting_key  VARCHAR(64)  PRIMARY KEY,
    value        TEXT         NOT NULL,
    updated_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_by   UUID         REFERENCES users (id)
);
