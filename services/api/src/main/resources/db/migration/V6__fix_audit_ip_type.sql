-- V6: Change audit_log.ip_address from inet to varchar to allow JPA String binding
ALTER TABLE audit_log ALTER COLUMN ip_address TYPE VARCHAR(50) USING ip_address::text;
