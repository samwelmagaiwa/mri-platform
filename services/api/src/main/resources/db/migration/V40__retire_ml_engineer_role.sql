-- V40: Retire the ML_ENGINEER role. What it did (registering and approving AI models, AI analytics, research exports,
-- 3D Slicer access) belongs to ADMIN, which already holds all of it in the API (@PreAuthorize) and here.

-- 1. ADMIN keeps, and regains if an administrator switched one off, every feature ML_ENGINEER was allowed.
INSERT INTO feature_permissions (feature_key, role, allowed)
SELECT feature_key, 'ADMIN', TRUE
FROM feature_permissions
WHERE role = 'ML_ENGINEER' AND allowed
ON CONFLICT (feature_key, role) DO UPDATE SET allowed = TRUE;

-- 2. An account whose only role is ML_ENGINEER would be left with no role at all, and an active account with no role
--    can still read the worklist. It is switched off, not deleted: audit records and model approvals point to it.
--    This includes the seeded 'ml_engineer' account of V8, whose password is written in that migration.
UPDATE users SET is_active = FALSE, updated_at = now()
WHERE id IN (SELECT ur.user_id
   FROM user_roles ur
   JOIN roles r ON r.id = ur.role_id
   WHERE r.name = 'ML_ENGINEER'
     AND NOT EXISTS (
       SELECT 1
       FROM user_roles other
       JOIN roles ro ON ro.id = other.role_id
       WHERE other.user_id = ur.user_id AND ro.name <> 'ML_ENGINEER'));

DELETE FROM refresh_tokens
WHERE user_id IN (SELECT ur.user_id
   FROM user_roles ur
   JOIN roles r ON r.id = ur.role_id
   WHERE r.name = 'ML_ENGINEER'
     AND NOT EXISTS (
       SELECT 1
       FROM user_roles other
       JOIN roles ro ON ro.id = other.role_id
       WHERE other.user_id = ur.user_id AND ro.name <> 'ML_ENGINEER'));

-- 3. Everyone else who held the role loses just that role; then the role and its permission rows go.
DELETE FROM user_roles WHERE role_id IN (SELECT id FROM roles WHERE name = 'ML_ENGINEER');
DELETE FROM feature_permissions WHERE role = 'ML_ENGINEER';
DELETE FROM roles WHERE name = 'ML_ENGINEER';
