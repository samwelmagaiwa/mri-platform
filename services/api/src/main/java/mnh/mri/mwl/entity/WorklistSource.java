package mnh.mri.mwl.entity;

/** Where a worklist entry came from. */
public enum WorklistSource {
  /** Booked by staff in the platform (walk-ins, or while the HIS link is unavailable). */
  MANUAL,
  /** Imported from a hospital information system order (his_orders). */
  HIS,
  /** Imported from a FHIR ServiceRequest (fhir_orders). */
  FHIR
}
