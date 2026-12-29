package mnh.mri.his.external;

import mnh.mri.his.HisOrder;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

/**
 * Worklist row returned to the Angular frontend for HIS-sourced orders.
 *
 * orderStatus values:
 *   P → PENDING    (order placed, patient not yet seen)
 *   A → ACCEPTED   (patient checked in / assigned to technician)
 *   R → REPORTED   (exam done, radiologist has dictated)
 *   V → VERIFIED   (report signed off / verified)
 *   C → CANCELLED  (order withdrawn by HIS — shown dimmed, never sent to scanner)
 *
 * sequenceNumber: priority within a single patient — 1 means do this exam first.
 */
public record ExternalWorklistItemDto(
    String orderNumber,
    String medicalRecordNumber,
    String registrationNumber, // hospital admission/reg number (may be blank for outpatients)
    String patientName,
    String ageDisplay,         // e.g. "68 yrs" parsed from "68.02.01"
    String sex,
    LocalDate orderDate,
    LocalTime orderTime,
    String orderType,          // R=Radiology, L=Laboratory
    String serviceName,
    String modality,           // DICOM modality code inferred from subGroupName/serviceName
    String orderStatus,        // raw code: P / A / R / V
    String orderStatusLabel,   // human-readable: PENDING / ACCEPTED / REPORTED / VERIFIED
    int sequenceNumber,
    String testCode,
    String serviceCode,
    String department,
    boolean saved              // from the copy kept earlier, not from the HIS just now
) {

    public static ExternalWorklistItemDto from(JeevaWorklistItem item) {
        return new ExternalWorklistItemDto(
            item.orderNumber(),
            item.medicalRecordNumber(),
            item.registrationNumber(),
            formatName(item.patientName()),
            parseAge(item.age()),
            item.sex(),
            parseDate(item.orderDate()),
            parseTime(item.orderTime()),
            item.orderType(),
            item.serviceName(),
            inferModality(item.subGroupName(), item.serviceName()),
            item.orderStatus(),
            mapStatusLabel(item.orderStatus()),
            parseSeq(item.sequenceNumber()),
            item.testCode(),
            item.serviceCode(),
            item.labDepartmentDescription(),
            false
        );
    }

    /**
     * A row from the copy the background sync keeps, for a day the HIS cannot return. The copy has no service, age,
     * sex, time, sequence or HIS status, so the row is labelled SAVED and is never taken for a current order.
     */
    public static ExternalWorklistItemDto saved(HisOrder order) {
        return new ExternalWorklistItemDto(
            order.getExternalOrderId(), order.getPatientId(), "", formatName(order.getPatientName()), "", "",
            order.getScheduledDate(), null, "R", "", order.getOrderedModality(), "", "SAVED", 0, "", "", "", true);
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
            case "C" -> "CANCELLED";
            default  -> code;
        };
    }

    /**
     * Derives a DICOM modality code using subGroupName as the primary signal
     * (e.g. "MLG MRI" → MR, "MLG CT" → CT) and falls back to serviceName.
     *
     * subGroupName typically has the form "&lt;facility&gt; &lt;MODALITY&gt;" so we
     * tokenise on whitespace and punctuation and check each word against a
     * known-keyword table.  The same tokeniser runs over serviceName when
     * subGroupName produces no match.
     */
    public static String inferModality(String subGroupName, String serviceName) {
        String fromGroup = matchWords(subGroupName);
        return "OT".equals(fromGroup) ? matchWords(serviceName) : fromGroup;
    }

    private static String matchWords(String name) {
        if (name == null || name.isBlank()) return "OT";
        // Normalise hyphens/slashes to spaces so "X-RAY" → "X RAY"
        String u = name.toUpperCase().replaceAll("[\\-/]", " ").trim();
        String[] tokens = u.split("\\s+");
        Set<String> words = new HashSet<>(Arrays.asList(tokens));
        // Rebuild to allow phrase checks
        String phrase = String.join(" ", tokens);

        if (words.contains("MRI") || words.contains("MR"))                           return "MR";
        if (words.contains("CT") || phrase.contains("COMPUTED TOMOGRAPHY"))          return "CT";
        if (words.contains("USS") || words.contains("ULTRASOUND") || words.contains("ECHO")) return "US";
        if (words.contains("MAMMOGRAPHY") || words.contains("MAMMOG") || words.contains("MAMMO")) return "MG";
        if (words.contains("FLUOROSCOPY") || words.contains("FLUORO") || words.contains("BARIUM")) return "RF";
        if (words.contains("ANGIOGRAPHY") || words.contains("ANGIO") || words.contains("INTERVENTIONAL")) return "XA";
        if (words.contains("NUCLEAR") || words.contains("NM"))                       return "NM";
        if (words.contains("PET"))                                                    return "PT";
        if (words.contains("DEXA") || phrase.contains("BONE DENSITY"))               return "MG";
        if (phrase.contains("X RAY") || words.contains("XRAY") || words.contains("OPG") || phrase.contains("CHEST PA")) return "CR";
        return "OT";
    }
}
