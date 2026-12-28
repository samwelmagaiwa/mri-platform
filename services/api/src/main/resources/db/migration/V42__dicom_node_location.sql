-- Where a DICOM node is (free text shown to users) and whether a retrieve search includes it by default.
ALTER TABLE dicom_nodes ADD COLUMN location VARCHAR(64);
ALTER TABLE dicom_nodes ADD COLUMN auto_search BOOLEAN NOT NULL DEFAULT TRUE;
