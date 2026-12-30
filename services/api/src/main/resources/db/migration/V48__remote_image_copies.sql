-- Port of a node's image streaming service (ClearCanvas: WADO, 1000). When set, studies are read from the node over it
-- instead of asking the node to send them (C-MOVE), which requires the node to know us.
ALTER TABLE dicom_nodes ADD COLUMN stream_port INTEGER CHECK (stream_port BETWEEN 1 AND 65535);

-- Studies read that way stay on the other server; what is here is a temporary copy, removed when nobody opens it.
CREATE TABLE remote_copies (
    study_instance_uid VARCHAR(64) PRIMARY KEY,
    node               VARCHAR(64) NOT NULL,
    complete           BOOLEAN     NOT NULL DEFAULT FALSE,
    last_opened_at     TIMESTAMPTZ NOT NULL
);
CREATE INDEX idx_remote_copies_last_opened ON remote_copies (last_opened_at);

-- Exactly the images that were brought here, so that nothing made on this platform (annotations, reports) is removed.
CREATE TABLE remote_copy_images (
    study_instance_uid VARCHAR(64) NOT NULL REFERENCES remote_copies (study_instance_uid) ON DELETE CASCADE,
    orthanc_id         VARCHAR(64) NOT NULL,
    PRIMARY KEY (study_instance_uid, orthanc_id)
);
