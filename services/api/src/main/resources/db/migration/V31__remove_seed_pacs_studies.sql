-- Remove seed/demo PACS studies used only during development.
-- These patients have sequential MRNs (MRN-10001..MRN-10005) and were
-- imported to populate the worklist before the live Jeeva HIS API was wired.
-- Tables without ON DELETE CASCADE must be cleared manually first.

DELETE FROM critical_results
  WHERE study_id IN (
    SELECT id FROM studies WHERE patient_id IN ('MRN-10001','MRN-10002','MRN-10003','MRN-10004','MRN-10005')
  );

DELETE FROM study_corrections
  WHERE study_id IN (
    SELECT id FROM studies WHERE patient_id IN ('MRN-10001','MRN-10002','MRN-10003','MRN-10004','MRN-10005')
  )
  OR related_study_id IN (
    SELECT id FROM studies WHERE patient_id IN ('MRN-10001','MRN-10002','MRN-10003','MRN-10004','MRN-10005')
  );

-- Delete the studies themselves; cascades to series, assignments, reports,
-- ai_analysis_jobs, burn_jobs, dicomweb_tokens, send_jobs.
DELETE FROM studies
  WHERE patient_id IN ('MRN-10001','MRN-10002','MRN-10003','MRN-10004','MRN-10005');
