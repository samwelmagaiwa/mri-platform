package mnh.mri.his.external;

import java.time.LocalDate;
import java.time.LocalTime;

/**
 * Worklist row returned to the Angular frontend for HIS-sourced orders.
 *
 * orderStatus values:
 *   P → PENDING    (order placed, patient not yet seen)
 *   A → ACCEPTED   (patient checked in / assigned to technician)
 *   R → REPORTED   (exam done, radiologist has dictated)
 *   V → VERIFIED   (report signed off / verified)
 *
 * sequenceNumber: priority within a single patient — 1 means do this exam first.
 */
public record ExternalWorklistItemDto(
    String orderNumber,
    String medicalRecordNumber,
    String patientName,
    String ageDisplay,       // e.g. "68 yrs" parsed from "68.02.01"
    String sex,
    LocalDate orderDate,
    LocalTime orderTime,
    String serviceName,
    String modality,         // DICOM modality code inferred from serviceName
    String orderStatus,      // raw code: P / A / R / V
    String orderStatusLabel, // human-readable: PENDING / ACCEPTED / REPORTED / VERIFIED
    int sequenceNumber,
    String testCode,
    String serviceCode,
    String department
) {

    public static ExternalWorklistItemDto from(JeevaWorklistItem item) {
        return new ExternalWorklistItemDto(
            item.orderNumber(),
            item.medicalRecordNumber(),
            formatName(item.patientName()),
            parseAge(item.age()),
            item.sex(),
            parseDate(item.orderDate()),
            parseTime(item.orderTime()),
            item.serviceName(),
            inferModality(item.serviceName()),
            item.orderStatus(),
            mapStatusLabel(item.orderStatus()),
            parseSeq(item.sequenceNumber()),
            item.testCode(),
            item.serviceCode(),
            item.labDepartmentDescription()
        );
    }

    // ── Helpers ──────────────────────────────────────────────────────────────

    /** "ABDALLAH A MTILA" → "Abdallah A Mtila" */
    private static String formatName(String raw) {
        if (raw == null || raw.isBlank()) return "";
        String[] parts = raw.trim().split("\\s+");
        StringBuilder sb = new StringBuilder();
        for (String part : parts) {
            if (!sb.isEmpty()) sb.append(' ');
            sb.append(part.substring(0, 1).toUpperCase());
            if (part.length() > 1) sb.append(part.substring(1).toLowerCase());
        }
        return sb.toString();
    }

    /** "68.02.01" (years.months.days) → "68 yrs" */
    private static String parseAge(String raw) {
        if (raw == null || raw.isBlank()) return "";
        String[] parts = raw.split("\\.");
        try { return parts[0] + " yrs"; } catch (Exception e) { return raw; }
    }

    /** "20261124" → LocalDate */
    private static LocalDate parseDate(String raw) {
        if (raw == null || raw.length() != 8) return null;
        try {
            int y = Integer.parseInt(raw.substring(0, 4));
            int m = Integer.parseInt(raw.substring(4, 6));
            int d = Integer.parseInt(raw.substring(6, 8));
            return LocalDate.of(y, m, d);
        } catch (Exception e) { return null; }
    }

    /** "09:26:34" → LocalTime */
    private static LocalTime parseTime(String raw) {
        if (raw == null || raw.isBlank()) return null;
        try { return LocalTime.parse(raw); } catch (Exception e) { return null; }
    }

    private static int parseSeq(String raw) {
        try { return Integer.parseInt(raw); } catch (Exception e) { return 99; }
    }

    private static String mapStatusLabel(String code) {
        if (code == null) return "UNKNOWN";
        return switch (code.toUpperCase()) {
            case "P" -> "PENDING";
            case "A" -> "ACCEPTED";
            case "R" -> "REPORTED";
            case "V" -> "VERIFIED";
            default  -> code;
        };
    }

    /**
     * Best-effort DICOM modality code inferred from the service name.
     * Extend this table as new service types are encountered.
     */
    static String inferModality(String name) {
        if (name == null) return "OT";
        String u = name.toUpperCase();
        if (u.contains("MRI") || u.contains(" MR ") || u.startsWith("MR "))  return "MR";
        if (u.startsWith("CT ") || u.contains(" CT ") || u.contains("COMPUTED TOMOGRAPHY")) return "CT";
        if (u.contains("USS ") || u.contains("ULTRASOUND") || u.contains("ECHO")) return "US";
        if (u.contains("MAMMOG")) return "MG";
        if (u.contains("FLUORO") || u.contains("BARIUM") || u.contains("SWALLOW")) return "RF";
        if (u.contains("ANGIO") || u.contains("INTERVENT")) return "XA";
        if (u.contains("NUCLEAR") || u.startsWith("NM ")) return "NM";
        if (u.contains("PET")) return "PT";
        if (u.contains("DEXA") || u.contains("BONE DENSITY")) return "MG";
        if (u.contains("X-RAY") || u.contains("XRAY") || u.contains("OPG") || u.contains("CHEST PA")) return "CR";
        return "OT";
    }
}
