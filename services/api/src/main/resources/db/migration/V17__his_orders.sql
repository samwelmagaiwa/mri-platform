CREATE TABLE his_orders (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    external_order_id   VARCHAR(100) NOT NULL,
    patient_id          VARCHAR(50)  NOT NULL,
    patient_name        VARCHAR(200),
    ordered_modality    VARCHAR(16)  NOT NULL,
    accession_number    VARCHAR(50),
    scheduled_date      DATE         NOT NULL,
    status              VARCHAR(30)  NOT NULL DEFAULT 'SCHEDULED',
    synced_at           TIMESTAMPTZ  NOT NULL DEFAULT now(),
    created_at          TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT his_orders_external_id_uq UNIQUE (external_order_id)
);

CREATE INDEX idx_his_orders_patient        ON his_orders (patient_id);
CREATE INDEX idx_his_orders_modality_date  ON his_orders (ordered_modality, scheduled_date);
CREATE INDEX idx_his_orders_status         ON his_orders (status);
