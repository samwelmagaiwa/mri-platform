-- Add clinician_portal feature key to feature_permissions.
-- Only CLINICIAN role gets access by default; all others are denied.
INSERT INTO feature_permissions (feature_key, role, allowed)
VALUES
  ('clinician_portal', 'ADMIN',         false),
  ('clinician_portal', 'RADIOLOGIST',   false),
  ('clinician_portal', 'RADIOLOGY_HOD', false),
  ('clinician_portal', 'TECHNICIAN',    false),
  ('clinician_portal', 'ML_ENGINEER',   false),
  ('clinician_portal', 'CLINICIAN',     true)
ON CONFLICT (feature_key, role) DO NOTHING;
