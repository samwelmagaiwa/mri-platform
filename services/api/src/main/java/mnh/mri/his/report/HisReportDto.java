package mnh.mri.his.report;

import java.time.LocalDateTime;

/**
 * The answer to "show me the report of this order". {@code report} is present only when {@code state} is
 * {@code AVAILABLE}.
 */
public record HisReportDto(State state, Report report) {

    public enum State {
        AVAILABLE,
        /** The HIS report service has not been connected to this platform. */
        NOT_CONNECTED,
        /** The HIS has no report for this order (or it is not for this user to see). */
        NOT_FOUND,
        /** There is a report, but it is not signed off yet and doctors only get signed reports. */
        NOT_VERIFIED,
        /** The HIS could not be read just now. */
        UNREACHABLE
    }

    public record Report(
        String findings,
        String impression,
        String reportedBy,
        LocalDateTime reportedAt,
        String verifiedBy,
        LocalDateTime verifiedAt,
        boolean verified) {}

    static HisReportDto of(State state) {
        return new HisReportDto(state, null);
    }

    static HisReportDto available(HisReport r) {
        return new HisReportDto(State.AVAILABLE, new Report(
            r.findings(), r.impression(), r.reportedBy(), r.reportedAt(), r.verifiedBy(), r.verifiedAt(),
            r.verified()));
    }
}
