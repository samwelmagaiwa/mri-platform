-- V7: Seed default users for development / first-run
-- Passwords are BCrypt(cost=12). Change ALL passwords before any real deployment.
--
-- admin      / Admin@MNH2024!
-- radiologist/ Radiol@MNH2024!
-- technician / Tech@MNH2024!

INSERT INTO users (id, username, email, password_hash, is_active, must_change_password)
VALUES
    ('00000000-0000-0000-0000-000000000001',
     'admin',
     'admin@mnh.go.tz',
     '$2b$12$XQu7a.7YF3tLB0Fkt1Z8OeUWabZCx7owqFmjAGTMXjFW3rx5NzMoO',
     true,
     false),

    ('00000000-0000-0000-0000-000000000002',
     'radiologist',
     'radiologist@mnh.go.tz',
     '$2b$12$ecZi5G4xxOixlPveLpDvWuv7RBTDhZh/aZapJrVxneRAK.d20p9tu',
     true,
     false),

    ('00000000-0000-0000-0000-000000000003',
     'technician',
     'technician@mnh.go.tz',
     '$2b$12$S69MOPY5YPoHz/k/XZn4nu4Cpw/2v8BWcKeEGCi/67YV4v4sI8pBu',
     true,
     false)
ON CONFLICT DO NOTHING;

INSERT INTO user_roles (user_id, role_id)
SELECT u.id, r.id
FROM (VALUES
    ('00000000-0000-0000-0000-000000000001', 'ADMIN'),
    ('00000000-0000-0000-0000-000000000002', 'RADIOLOGIST'),
    ('00000000-0000-0000-0000-000000000003', 'TECHNICIAN')
) AS mapping(uid, rname)
JOIN users u ON u.id = mapping.uid::uuid
JOIN roles r ON r.name = mapping.rname
ON CONFLICT DO NOTHING;
