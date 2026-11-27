-- Remove all HIS orders that were inserted by StubHisOrderSource (order IDs start with STUB-).
-- These are development artefacts and must not appear in the real worklist.
DELETE FROM his_orders WHERE external_order_id LIKE 'STUB-%';
