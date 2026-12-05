-- T2-04: Intake screen feature permission — ADMIN and TECHNICIAN only by default.
INSERT INTO feature_permissions (feature_key, role, allowed) VALUES
  ('intake', 'ADMIN',         TRUE),
  ('intake', 'RADIOLOGIST',   FALSE),
  ('intake', 'RADIOLOGY_HOD', FALSE),
  ('intake', 'TECHNICIAN',    TRUE),
  ('intake', 'ML_ENGINEER',   FALSE),
  ('intake', 'CLINICIAN',     FALSE)
ON CONFLICT (feature_key, role) DO NOTHING;
