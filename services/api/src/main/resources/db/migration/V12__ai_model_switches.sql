-- V12: Per-model on/off switches for the AI functions, controlled by administrators.
--
-- Each row is one AI function exposed by the inference service (routing.py FUNCTIONS).
-- A disabled model is refused by the API when an analysis is requested and is not
-- offered in the viewer's "Run AI" list. Experimental models carry a caution label
-- shown wherever they are offered.
--
-- Abdominal Organ Volumetry starts DISABLED and EXPERIMENTAL: on CPU the service uses
-- the 3 mm whole-body model, which badly under-measures organs (e.g. a 13 mL liver on
-- a real chest/abdomen/pelvis CT during commissioning, 16 Nov 2026).

CREATE TABLE ai_models (
    id            VARCHAR(64)  PRIMARY KEY,               -- stable id shared with inference
    name          VARCHAR(120) NOT NULL,
    enabled       BOOLEAN      NOT NULL DEFAULT FALSE,
    experimental  BOOLEAN      NOT NULL DEFAULT FALSE,
    caution       TEXT,                                   -- shown next to the model when set
    updated_at    TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_by    UUID         REFERENCES users(id)
);

INSERT INTO ai_models (id, name, enabled, experimental, caution) VALUES
    ('brain-tumour-segmentation',   'Brain Tumour Segmentation',   TRUE,  FALSE, NULL),
    ('lung-nodule-detection',       'Lung Nodule Detection',       TRUE,  FALSE, NULL),
    ('pancreatic-lesion-detection', 'Pancreatic Lesion Detection', TRUE,  FALSE,
        'Slow on CPU (about 15–60 min per abdominal CT).'),
    ('abdominal-organ-volumetry',   'Abdominal Organ Volumetry',   FALSE, TRUE,
        'Experimental — organ volumes are not validated and are known to under-measure. '
        || 'Do not use for clinical decisions.');

-- The AI models each analysis was asked to run (comma-separated ids), so retries
-- resubmit exactly the same selection. NULL for jobs created before V12.
ALTER TABLE analysis_jobs ADD COLUMN requested_models TEXT;
