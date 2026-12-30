-- V47: audit_log only grows. The application inserts entries and reads them; nothing may edit or remove them.
-- The table owner or a superuser can still switch these triggers off, so this stops faults in code and
-- ordinary SQL, not somebody who controls the database.
CREATE FUNCTION audit_log_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'audit_log is append-only: % is not allowed', TG_OP
        USING ERRCODE = 'insufficient_privilege';
END;
$$;

-- Per row, so that removing a user who never appears in the log is not refused.
CREATE TRIGGER trg_audit_log_no_change
    BEFORE UPDATE OR DELETE ON audit_log
    FOR EACH ROW EXECUTE FUNCTION audit_log_append_only();

CREATE TRIGGER trg_audit_log_no_truncate
    BEFORE TRUNCATE ON audit_log
    FOR EACH STATEMENT EXECUTE FUNCTION audit_log_append_only();

-- Fire in replica sessions too, where ordinary triggers are skipped.
ALTER TABLE audit_log ENABLE ALWAYS TRIGGER trg_audit_log_no_change;
ALTER TABLE audit_log ENABLE ALWAYS TRIGGER trg_audit_log_no_truncate;
