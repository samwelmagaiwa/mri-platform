-- V32: Expand the CHECK constraint on dicom_nodes.node_type to include
--      the new per-modality scanner subtypes added in the per-modality DICOM
--      node type feature.  The column is still VARCHAR(16); the longest new
--      value is 11 chars (MRI_SCANNER, WORKSTATION, REMOTE_PACS).

ALTER TABLE dicom_nodes DROP CONSTRAINT IF EXISTS dicom_nodes_node_type_check;

ALTER TABLE dicom_nodes ADD CONSTRAINT dicom_nodes_node_type_check
    CHECK (node_type IN (
        'SCANNER',
        'MRI_SCANNER',
        'CT_SCANNER',
        'US_SCANNER',
        'CR_SCANNER',
        'MG_SCANNER',
        'XA_SCANNER',
        'RF_SCANNER',
        'NM_SCANNER',
        'REMOTE_PACS',
        'WORKSTATION',
        'PRINTER'
    ));
