-- V10: Register the multi-model AI router as the APPROVED model version.
--
-- The inference service now chooses the clinical model from each study's own
-- DICOM tags (services/inference/app/pipelines/routing.py):
--   MR brain   → brats_mri_segmentation          (brain tumour, T1c/T1/T2/FLAIR)
--   CT chest   → lung_nodule_ct_detection        (pulmonary nodules)
--   CT abdomen → pancreas_ct_dints_segmentation  (pancreatic lesion)
--                + wholeBody_ct_segmentation     (organ volumetry, 3 mm model)
-- Other studies (e.g. CT head, non-brain MRI) are rejected with a reason.
-- Each finding records the exact bundle name/version in its geometry JSON.
--
-- Every previously APPROVED entry (seeded or created in the Models screen) is
-- RETIRED, not deleted, so earlier analysis jobs keep their model history and
-- the router is the only approved model. The router is inserted first so the
-- platform is never left without an approved model.

INSERT INTO model_versions (id, name, version, description, status, created_by, approved_by)
SELECT
    '00000000-0000-0000-0001-000000000002',
    'mnh-ai-router',
    '2.0.0',
    'MONAI Model Zoo, routed per study: MR brain → brats_mri_segmentation 0.5.2; '
    || 'CT chest → lung_nodule_ct_detection 0.6.10; CT abdomen → pancreas_ct_dints_segmentation 0.5.2 '
    || '+ wholeBody_ct_segmentation 0.2.7 (organ volumes). Unsupported studies are rejected with a reason. '
    || 'Advisory only: all findings require radiologist confirmation (FR-034).',
    'APPROVED',
    ml.id,
    adm.id
FROM users ml, users adm
WHERE ml.username = 'ml_engineer'
  AND adm.username = 'admin'
ON CONFLICT DO NOTHING;

UPDATE model_versions
SET status = 'RETIRED', updated_at = now()
WHERE status = 'APPROVED'
  AND NOT (name = 'mnh-ai-router' AND version = '2.0.0')
  AND EXISTS (
      SELECT 1 FROM model_versions
      WHERE name = 'mnh-ai-router' AND version = '2.0.0' AND status = 'APPROVED'
  );
