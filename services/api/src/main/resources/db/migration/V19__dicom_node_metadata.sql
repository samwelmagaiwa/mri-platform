-- V19: Platform-side details of DICOM nodes.
--
-- Orthanc stores each node's AE title, host, port and permissions, but has no field for
-- the node's role or a free-text manufacturer: its "Manufacturer" setting only accepts
-- values that switch vendor-specific DICOM behaviour (Generic, GE, ...). Earlier code
-- encoded the role into that field ("SCANNER__Siemens"), which Orthanc rejects, so no
-- node could be saved. The role and label now live here, keyed by the Orthanc node name.

CREATE TABLE dicom_nodes (
    name                VARCHAR(64)  PRIMARY KEY,           -- Orthanc modality name
    node_type           VARCHAR(16)  NOT NULL
                        CHECK (node_type IN ('SCANNER', 'REMOTE_PACS', 'WORKSTATION', 'PRINTER')),
    manufacturer_label  VARCHAR(64),                        -- free text, e.g. "Siemens Magnetom Vida"
    updated_at          TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_by          UUID         REFERENCES users(id)
);
