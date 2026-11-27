-- Role-feature permission matrix: persisted so admins can toggle access via the UI.
-- Each (feature_key, role) pair has an `allowed` flag; the UI reads these to control
-- sidebar visibility and feature availability.
CREATE TABLE feature_permissions (
    id         UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    feature_key VARCHAR(60)  NOT NULL,
    role        VARCHAR(30)  NOT NULL,
    allowed     BOOLEAN      NOT NULL DEFAULT FALSE,
    CONSTRAINT uq_feature_role UNIQUE (feature_key, role)
);

-- ── Seed defaults (matches PERM_MATRIX in the Angular admin component) ────────
INSERT INTO feature_permissions (feature_key, role, allowed) VALUES
  -- statistics_dashboard
  ('statistics_dashboard', 'ADMIN',       TRUE),
  ('statistics_dashboard', 'RADIOLOGIST', FALSE),
  ('statistics_dashboard', 'TECHNICIAN',  FALSE),
  ('statistics_dashboard', 'ML_ENGINEER', FALSE),
  ('statistics_dashboard', 'CLINICIAN',   FALSE),
  -- platform_monitoring
  ('platform_monitoring', 'ADMIN',       TRUE),
  ('platform_monitoring', 'RADIOLOGIST', FALSE),
  ('platform_monitoring', 'TECHNICIAN',  FALSE),
  ('platform_monitoring', 'ML_ENGINEER', FALSE),
  ('platform_monitoring', 'CLINICIAN',   FALSE),
  -- worklist
  ('worklist', 'ADMIN',       TRUE),
  ('worklist', 'RADIOLOGIST', TRUE),
  ('worklist', 'TECHNICIAN',  TRUE),
  ('worklist', 'ML_ENGINEER', TRUE),
  ('worklist', 'CLINICIAN',   TRUE),
  -- study_viewer
  ('study_viewer', 'ADMIN',       TRUE),
  ('study_viewer', 'RADIOLOGIST', TRUE),
  ('study_viewer', 'TECHNICIAN',  TRUE),
  ('study_viewer', 'ML_ENGINEER', FALSE),
  ('study_viewer', 'CLINICIAN',   TRUE),
  -- report_editor
  ('report_editor', 'ADMIN',       TRUE),
  ('report_editor', 'RADIOLOGIST', TRUE),
  ('report_editor', 'TECHNICIAN',  FALSE),
  ('report_editor', 'ML_ENGINEER', FALSE),
  ('report_editor', 'CLINICIAN',   FALSE),
  -- critical_results
  ('critical_results', 'ADMIN',       TRUE),
  ('critical_results', 'RADIOLOGIST', TRUE),
  ('critical_results', 'TECHNICIAN',  FALSE),
  ('critical_results', 'ML_ENGINEER', FALSE),
  ('critical_results', 'CLINICIAN',   FALSE),
  -- scanner_worklist
  ('scanner_worklist', 'ADMIN',       TRUE),
  ('scanner_worklist', 'RADIOLOGIST', TRUE),
  ('scanner_worklist', 'TECHNICIAN',  TRUE),
  ('scanner_worklist', 'ML_ENGINEER', FALSE),
  ('scanner_worklist', 'CLINICIAN',   FALSE),
  -- fhir_orders
  ('fhir_orders', 'ADMIN',       TRUE),
  ('fhir_orders', 'RADIOLOGIST', TRUE),
  ('fhir_orders', 'TECHNICIAN',  TRUE),
  ('fhir_orders', 'ML_ENGINEER', FALSE),
  ('fhir_orders', 'CLINICIAN',   FALSE),
  -- report_templates
  ('report_templates', 'ADMIN',       TRUE),
  ('report_templates', 'RADIOLOGIST', TRUE),
  ('report_templates', 'TECHNICIAN',  FALSE),
  ('report_templates', 'ML_ENGINEER', FALSE),
  ('report_templates', 'CLINICIAN',   FALSE),
  -- upload_studies
  ('upload_studies', 'ADMIN',       TRUE),
  ('upload_studies', 'RADIOLOGIST', FALSE),
  ('upload_studies', 'TECHNICIAN',  TRUE),
  ('upload_studies', 'ML_ENGINEER', FALSE),
  ('upload_studies', 'CLINICIAN',   FALSE),
  -- disc_burn
  ('disc_burn', 'ADMIN',       TRUE),
  ('disc_burn', 'RADIOLOGIST', TRUE),
  ('disc_burn', 'TECHNICIAN',  TRUE),
  ('disc_burn', 'ML_ENGINEER', FALSE),
  ('disc_burn', 'CLINICIAN',   FALSE),
  -- ai_findings
  ('ai_findings', 'ADMIN',       TRUE),
  ('ai_findings', 'RADIOLOGIST', TRUE),
  ('ai_findings', 'TECHNICIAN',  FALSE),
  ('ai_findings', 'ML_ENGINEER', TRUE),
  ('ai_findings', 'CLINICIAN',   TRUE),
  -- ai_models
  ('ai_models', 'ADMIN',       TRUE),
  ('ai_models', 'RADIOLOGIST', TRUE),
  ('ai_models', 'TECHNICIAN',  FALSE),
  ('ai_models', 'ML_ENGINEER', TRUE),
  ('ai_models', 'CLINICIAN',   FALSE),
  -- ai_analytics
  ('ai_analytics', 'ADMIN',       TRUE),
  ('ai_analytics', 'RADIOLOGIST', FALSE),
  ('ai_analytics', 'TECHNICIAN',  FALSE),
  ('ai_analytics', 'ML_ENGINEER', TRUE),
  ('ai_analytics', 'CLINICIAN',   FALSE),
  -- research_export
  ('research_export', 'ADMIN',       TRUE),
  ('research_export', 'RADIOLOGIST', TRUE),
  ('research_export', 'TECHNICIAN',  FALSE),
  ('research_export', 'ML_ENGINEER', TRUE),
  ('research_export', 'CLINICIAN',   FALSE),
  -- slicer_access
  ('slicer_access', 'ADMIN',       TRUE),
  ('slicer_access', 'RADIOLOGIST', TRUE),
  ('slicer_access', 'TECHNICIAN',  FALSE),
  ('slicer_access', 'ML_ENGINEER', TRUE),
  ('slicer_access', 'CLINICIAN',   FALSE),
  -- user_management
  ('user_management', 'ADMIN',       TRUE),
  ('user_management', 'RADIOLOGIST', FALSE),
  ('user_management', 'TECHNICIAN',  FALSE),
  ('user_management', 'ML_ENGINEER', FALSE),
  ('user_management', 'CLINICIAN',   FALSE),
  -- departments
  ('departments', 'ADMIN',       TRUE),
  ('departments', 'RADIOLOGIST', FALSE),
  ('departments', 'TECHNICIAN',  FALSE),
  ('departments', 'ML_ENGINEER', FALSE),
  ('departments', 'CLINICIAN',   FALSE),
  -- dicom_nodes
  ('dicom_nodes', 'ADMIN',       TRUE),
  ('dicom_nodes', 'RADIOLOGIST', FALSE),
  ('dicom_nodes', 'TECHNICIAN',  FALSE),
  ('dicom_nodes', 'ML_ENGINEER', FALSE),
  ('dicom_nodes', 'CLINICIAN',   FALSE),
  -- audit_log
  ('audit_log', 'ADMIN',       TRUE),
  ('audit_log', 'RADIOLOGIST', FALSE),
  ('audit_log', 'TECHNICIAN',  FALSE),
  ('audit_log', 'ML_ENGINEER', FALSE),
  ('audit_log', 'CLINICIAN',   FALSE);
