package mnh.mri.his.report;

import java.time.LocalDateTime;

/**
 * A radiology report as the HIS holds it.
 *
 * @param medicalRecordNumber whose report it is, as the HIS says; decides who may read it
 * @param verifiedBy          null while the report has not been signed off
 */
public record HisReport(
    String medicalRecordNumber,
    String findings,
    String impression,
    String reportedBy,
    LocalDateTime reportedAt,
    String verifiedBy,
    LocalDateTime verifiedAt) {

    /** Signed off: anything else is a preliminary report. */
    public boolean verified() {
        return verifiedAt != null;
    }
}
