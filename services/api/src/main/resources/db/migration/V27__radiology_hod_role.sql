-- V27: Add RADIOLOGY_HOD role (Head of Radiology Department)
-- HOD = senior radiologist with department oversight; broader access than
-- a plain radiologist but cannot administer platform users or DICOM nodes.

INSERT INTO roles (name) VALUES ('RADIOLOGY_HOD');

INSERT INTO feature_permissions (feature_key, role, allowed) VALUES
  ('statistics_dashboard', 'RADIOLOGY_HOD', TRUE),
  ('platform_monitoring',  'RADIOLOGY_HOD', TRUE),
  ('worklist',             'RADIOLOGY_HOD', TRUE),
  ('study_viewer',         'RADIOLOGY_HOD', TRUE),
  ('report_editor',        'RADIOLOGY_HOD', TRUE),
  ('critical_results',     'RADIOLOGY_HOD', TRUE),
  ('scanner_worklist',     'RADIOLOGY_HOD', TRUE),
  ('fhir_orders',          'RADIOLOGY_HOD', TRUE),
  ('report_templates',     'RADIOLOGY_HOD', TRUE),
  ('upload_studies',       'RADIOLOGY_HOD', TRUE),
  ('disc_burn',            'RADIOLOGY_HOD', TRUE),
  ('ai_findings',          'RADIOLOGY_HOD', TRUE),
  ('ai_models',            'RADIOLOGY_HOD', TRUE),
  ('ai_analytics',         'RADIOLOGY_HOD', TRUE),
  ('research_export',      'RADIOLOGY_HOD', TRUE),
  ('slicer_access',        'RADIOLOGY_HOD', TRUE),
  ('user_management',      'RADIOLOGY_HOD', FALSE),
  ('departments',          'RADIOLOGY_HOD', TRUE),
  ('dicom_nodes',          'RADIOLOGY_HOD', FALSE),
  ('audit_log',            'RADIOLOGY_HOD', TRUE);
