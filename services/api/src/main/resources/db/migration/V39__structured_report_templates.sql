-- V39: structured report templates and reusable phrases (macros).
--
-- Backward compatible by construction:
--   * report_templates keeps its flat `body` (older clients and the web template editor still use it).
--     Structured templates add `sections`, an ordered JSON array of
--     {key, title, kind, text}; the API derives `body` from it on every save so both views agree.
--   * reports / report_addenda / the signed-report trigger are NOT touched: a signed report is
--     rendered from reports.content + reports.impression exactly as before.
--   * the seed rows are inserted only when no template of that name exists, so re-running or a
--     manual pre-seed by an administrator is safe.

ALTER TABLE report_templates
    ADD COLUMN sections       JSONB,
    ADD COLUMN system_default BOOLEAN NOT NULL DEFAULT FALSE,
    ADD CONSTRAINT chk_report_templates_sections_array
        CHECK (sections IS NULL OR jsonb_typeof(sections) = 'array');

-- ── Reusable phrases ("macros"): a short shortcut expands to a standard sentence ─────────────────
CREATE TABLE report_phrases (
    id          UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    shortcut    VARCHAR(30)  NOT NULL,
    text        TEXT         NOT NULL,
    modality    VARCHAR(20),
    region      VARCHAR(60),
    created_by  UUID         REFERENCES users(id) ON DELETE SET NULL,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT chk_report_phrases_shortcut CHECK (shortcut ~ '^[a-z0-9_-]{2,30}$'),
    CONSTRAINT chk_report_phrases_text_len CHECK (char_length(text) BETWEEN 1 AND 2000)
);

-- One shortcut per modality (NULL modality = applies to every modality)
CREATE UNIQUE INDEX uq_report_phrases_shortcut ON report_phrases (shortcut, COALESCE(modality, ''));
CREATE INDEX idx_report_phrases_modality ON report_phrases (modality);

-- ── Seed: one general structured template per modality (CT, MR, XR, US) ─────────────────────────
-- Placeholders are written [[like this]]; the desktop client warns before signing while any remain.
INSERT INTO report_templates (name, modality, body, sections, system_default)
SELECT 'CT - general (structured)', 'CT', '', $json$[
  {"key":"clinical","title":"CLINICAL INFORMATION","kind":"CLINICAL","text":"[[indication / clinical question]]"},
  {"key":"technique","title":"TECHNIQUE","kind":"TECHNIQUE","text":"CT of the [[region]] [[with / without]] intravenous contrast. [[phase(s), slice thickness]]"},
  {"key":"comparison","title":"COMPARISON","kind":"COMPARISON","text":"[[prior study and date, or: None available]]"},
  {"key":"f_head_neck","title":"FINDINGS - HEAD AND NECK","kind":"FINDINGS","text":"[[describe or delete this region]]"},
  {"key":"f_chest","title":"FINDINGS - CHEST","kind":"FINDINGS","text":"[[describe or delete this region]]"},
  {"key":"f_abdomen_pelvis","title":"FINDINGS - ABDOMEN AND PELVIS","kind":"FINDINGS","text":"[[describe or delete this region]]"},
  {"key":"f_msk","title":"FINDINGS - MUSCULOSKELETAL","kind":"FINDINGS","text":"[[describe or delete this region]]"},
  {"key":"impression","title":"IMPRESSION","kind":"IMPRESSION","text":"1. [[main conclusion]]"}
]$json$::jsonb, TRUE
WHERE NOT EXISTS (SELECT 1 FROM report_templates WHERE name = 'CT - general (structured)');

INSERT INTO report_templates (name, modality, body, sections, system_default)
SELECT 'MRI - general (structured)', 'MR', '', $json$[
  {"key":"clinical","title":"CLINICAL INFORMATION","kind":"CLINICAL","text":"[[indication / clinical question]]"},
  {"key":"technique","title":"TECHNIQUE","kind":"TECHNIQUE","text":"MRI of the [[region]] [[with / without]] gadolinium contrast. Sequences: [[list sequences]]"},
  {"key":"comparison","title":"COMPARISON","kind":"COMPARISON","text":"[[prior study and date, or: None available]]"},
  {"key":"f_brain","title":"FINDINGS - BRAIN","kind":"FINDINGS","text":"[[describe or delete this region]]"},
  {"key":"f_spine","title":"FINDINGS - SPINE","kind":"FINDINGS","text":"[[describe or delete this region]]"},
  {"key":"f_other","title":"FINDINGS - OTHER REGIONS","kind":"FINDINGS","text":"[[describe or delete this region]]"},
  {"key":"impression","title":"IMPRESSION","kind":"IMPRESSION","text":"1. [[main conclusion]]"}
]$json$::jsonb, TRUE
WHERE NOT EXISTS (SELECT 1 FROM report_templates WHERE name = 'MRI - general (structured)');

INSERT INTO report_templates (name, modality, body, sections, system_default)
SELECT 'X-ray - general (structured)', 'XR', '', $json$[
  {"key":"clinical","title":"CLINICAL INFORMATION","kind":"CLINICAL","text":"[[indication / clinical question]]"},
  {"key":"technique","title":"TECHNIQUE","kind":"TECHNIQUE","text":"[[views obtained, e.g. PA and lateral]]"},
  {"key":"comparison","title":"COMPARISON","kind":"COMPARISON","text":"[[prior study and date, or: None available]]"},
  {"key":"f_chest","title":"FINDINGS - CHEST","kind":"FINDINGS","text":"[[describe or delete this region]]"},
  {"key":"f_skeleton","title":"FINDINGS - BONES AND JOINTS","kind":"FINDINGS","text":"[[describe or delete this region]]"},
  {"key":"f_soft_tissue","title":"FINDINGS - SOFT TISSUES","kind":"FINDINGS","text":"[[describe or delete this region]]"},
  {"key":"impression","title":"IMPRESSION","kind":"IMPRESSION","text":"1. [[main conclusion]]"}
]$json$::jsonb, TRUE
WHERE NOT EXISTS (SELECT 1 FROM report_templates WHERE name = 'X-ray - general (structured)');

INSERT INTO report_templates (name, modality, body, sections, system_default)
SELECT 'Ultrasound - general (structured)', 'US', '', $json$[
  {"key":"clinical","title":"CLINICAL INFORMATION","kind":"CLINICAL","text":"[[indication / clinical question]]"},
  {"key":"technique","title":"TECHNIQUE","kind":"TECHNIQUE","text":"[[transducer, approach, e.g. transabdominal]]"},
  {"key":"comparison","title":"COMPARISON","kind":"COMPARISON","text":"[[prior study and date, or: None available]]"},
  {"key":"f_liver_biliary","title":"FINDINGS - LIVER AND BILIARY TRACT","kind":"FINDINGS","text":"[[describe or delete this region]]"},
  {"key":"f_kidneys","title":"FINDINGS - KIDNEYS AND BLADDER","kind":"FINDINGS","text":"[[describe or delete this region]]"},
  {"key":"f_pelvis","title":"FINDINGS - PELVIS","kind":"FINDINGS","text":"[[describe or delete this region]]"},
  {"key":"f_other","title":"FINDINGS - OTHER","kind":"FINDINGS","text":"[[describe or delete this region]]"},
  {"key":"impression","title":"IMPRESSION","kind":"IMPRESSION","text":"1. [[main conclusion]]"}
]$json$::jsonb, TRUE
WHERE NOT EXISTS (SELECT 1 FROM report_templates WHERE name = 'Ultrasound - general (structured)');

-- Flat body for clients that predate sections: "TITLE:\ntext" blocks separated by a blank line.
-- (Same format the API's TemplateRenderer produces for templates saved later.)
UPDATE report_templates t
SET body = (
    SELECT string_agg((s.e ->> 'title') || E':\n' || (s.e ->> 'text'), E'\n\n' ORDER BY s.ord)
    FROM jsonb_array_elements(t.sections) WITH ORDINALITY AS s(e, ord))
WHERE t.system_default AND t.sections IS NOT NULL AND t.body = '';

-- ── Seed: a few standard phrases ─────────────────────────────────────────────────────────────────
INSERT INTO report_phrases (shortcut, text, modality, region) VALUES
  ('nocomp',  'No prior imaging is available for comparison.', NULL, NULL),
  ('comp',    'Compared with the previous examination of [[date]]: [[stable / improved / progressed]].', NULL, NULL),
  ('clincorr','Clinical correlation is recommended.', NULL, NULL),
  ('fu',      'Follow-up imaging in [[interval]] is recommended to confirm stability.', NULL, NULL),
  ('nofx',    'No acute fracture or dislocation. The joint spaces are preserved.', 'XR', 'Bones and joints'),
  ('lungclear','The lungs are clear. There is no focal consolidation, pleural effusion or pneumothorax.', 'XR', 'Chest'),
  ('nich',    'No acute intracranial haemorrhage, mass effect or midline shift.', 'CT', 'Head and neck'),
  ('nomass',  'No focal mass lesion is identified.', NULL, NULL)
ON CONFLICT DO NOTHING;
