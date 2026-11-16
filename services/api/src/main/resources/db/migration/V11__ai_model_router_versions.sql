-- V11: Correct the MONAI bundle versions recorded in V10's description.
--
-- V10 named lung_nodule_ct_detection 0.6.11, pancreas_ct_dints_segmentation 0.5.4
-- and wholeBody_ct_segmentation 0.2.9.  Those numbers came from the model-zoo
-- development branch and were never released.  The versions actually downloaded
-- (released, per the MONAI Model Zoo index models/model_info.json) are below.
-- V10 is left unchanged so already-migrated databases keep a valid checksum.

UPDATE model_versions
SET description =
    'MONAI Model Zoo, routed per study: MR brain → brats_mri_segmentation 0.5.2; '
    || 'CT chest → lung_nodule_ct_detection 0.6.10; CT abdomen → pancreas_ct_dints_segmentation 0.5.2 '
    || '+ wholeBody_ct_segmentation 0.2.7 (organ volumes). Unsupported studies are rejected with a reason. '
    || 'Advisory only: all findings require radiologist confirmation (FR-034).',
    updated_at = now()
WHERE name = 'mnh-ai-router' AND version = '2.0.0';
