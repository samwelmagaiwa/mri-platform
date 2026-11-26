-- Reinstating a cancelled scanner worklist entry (POST /api/v1/scanner-worklist/{id}/reinstate).
--
-- The reinstated entry is a fresh copy of the cancelled one. It keeps the accession number and
-- the HIS/FHIR order link, so the hospital system still matches the images and receives the
-- completion. The cancelled row stays unchanged as history. Accession and order link therefore
-- only need to be unique among LIVE entries (not CANCELLED / EXPIRED). The StudyInstanceUID stays
-- globally unique: every reinstatement gets a new one.

ALTER TABLE worklist_entries DROP CONSTRAINT IF EXISTS worklist_entries_accession_number_key;
ALTER TABLE worklist_entries DROP CONSTRAINT IF EXISTS worklist_entries_source_order_uq;

CREATE UNIQUE INDEX uq_worklist_entries_live_accession
    ON worklist_entries (accession_number)
    WHERE status NOT IN ('CANCELLED', 'EXPIRED');

CREATE UNIQUE INDEX uq_worklist_entries_live_source_order
    ON worklist_entries (source, source_order_id)
    WHERE source_order_id IS NOT NULL AND status NOT IN ('CANCELLED', 'EXPIRED');

-- Which cancelled entry this one was reinstated from. Unique: an entry is reinstated at most
-- once, which also stops a double-click from creating two copies.
ALTER TABLE worklist_entries
    ADD COLUMN reinstated_from_id UUID REFERENCES worklist_entries (id);

CREATE UNIQUE INDEX uq_worklist_entries_reinstated_from
    ON worklist_entries (reinstated_from_id)
    WHERE reinstated_from_id IS NOT NULL;
