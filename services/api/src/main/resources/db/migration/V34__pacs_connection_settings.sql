-- How scanners reach the PACS: the server address shown on the DICOM Nodes page
-- ("PACS-to-scanner settings") for the vendor engineer to enter on the scanner console.
-- The AE title and port are not stored: they are read live from Orthanc and from the port
-- docker-compose publishes, so they can never disagree with what is really listening.
-- One row only (id = 1); an admin updates it when the server's IP or host name changes.

CREATE TABLE pacs_connection_settings (
    id          SMALLINT     PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    host_ip     VARCHAR(15),                       -- IPv4 the scanners send to
    host_name   VARCHAR(253),                      -- optional DNS name of the same server
    note        VARCHAR(500),                      -- e.g. "MNH VLAN 236, ask IT for firewall changes"
    updated_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_by  UUID         REFERENCES users (id)
);
