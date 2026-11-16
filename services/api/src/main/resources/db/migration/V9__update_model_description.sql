-- V9: Update model description to reflect the actual MONAI Model Zoo bundle.
-- V8 incorrectly said UNETR; the pipeline uses SegResNet from the
-- brain_tumor_mri_segmentation bundle with BraTS (TC/WT/ET) output labels.
UPDATE model_versions
SET description =
    'MONAI Model Zoo — brats_mri_segmentation v0.5.2 (SegResNet, BraTS labels: TC / WT / ET). '
    || 'Single best-series MRI is replicated to 4 input channels. '
    || 'Advisory only: all regions require radiologist confirmation (FR-034).'
WHERE name = 'brain-tumour-seg'
  AND version = '1.0.0';
