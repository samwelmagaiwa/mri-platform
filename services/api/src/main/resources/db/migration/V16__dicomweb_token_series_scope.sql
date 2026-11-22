-- V16: Launch tokens limited to some series of a study.
--
-- "Open AI findings in 3D Slicer" needs only the analysed series and the AI
-- segmentation (DICOM SEG) — not the whole study (a chest/abdomen CT can hold
-- 2 400 images in many series). Slicer's slicer:// link can only name a study, so
-- the DICOMweb proxy lists just these series to the token and refuses the others.
--
-- Comma-separated SeriesInstanceUIDs; NULL = every series of the token's study.

ALTER TABLE dicomweb_tokens ADD COLUMN series_uids TEXT;
