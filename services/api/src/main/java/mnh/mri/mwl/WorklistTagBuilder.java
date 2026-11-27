package mnh.mri.mwl;

import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import mnh.mri.mwl.entity.WorklistEntry;
import mnh.mri.study.entity.StudyPriority;

/**
 * Builds the DICOM attributes of a Modality Worklist item (the body of Orthanc's
 * {@code POST /worklists/create}). Scanners copy these into the images they acquire,
 * most importantly StudyInstanceUID and AccessionNumber, which let the platform match
 * the arriving study to its order.
 */
final class WorklistTagBuilder {

  private static final DateTimeFormatter DA = DateTimeFormatter.ofPattern("yyyyMMdd");
  private static final DateTimeFormatter TM = DateTimeFormatter.ofPattern("HHmmss");

  private WorklistTagBuilder() {}

  static Map<String, Object> tags(WorklistEntry e, ZoneId zone) {
    ZonedDateTime start = e.getScheduledStart().atZone(zone);

    Map<String, Object> step = new LinkedHashMap<>();
    step.put("Modality", e.getModality());
    if (e.getStationAet() != null) {
      step.put("ScheduledStationAETitle", e.getStationAet());
    }
    step.put("ScheduledProcedureStepStartDate", start.format(DA));
    step.put("ScheduledProcedureStepStartTime", start.format(TM));
    step.put("ScheduledProcedureStepDescription", e.getProcedureDescription());
    step.put("ScheduledProcedureStepID", e.getAccessionNumber());

    Map<String, Object> tags = new LinkedHashMap<>();
    tags.put("SpecificCharacterSet", "ISO_IR 192");            // UTF-8 names
    tags.put("PatientID", e.getPatientId());
    tags.put("PatientName", e.getPatientName());
    if (e.getPatientBirthDate() != null) {
      tags.put("PatientBirthDate", e.getPatientBirthDate().format(DA));
    }
    if (e.getPatientSex() != null) {
      tags.put("PatientSex", e.getPatientSex());
    }
    tags.put("AccessionNumber", e.getAccessionNumber());
    tags.put("StudyInstanceUID", e.getStudyInstanceUid());
    tags.put("RequestedProcedureID", e.getAccessionNumber());
    tags.put("RequestedProcedureDescription", e.getProcedureDescription());
    tags.put("RequestedProcedurePriority", dicomPriority(e.getPriority()));
    if (e.getReferringPhysician() != null) {
      tags.put("ReferringPhysicianName", e.getReferringPhysician());
    }
    tags.put("ScheduledProcedureStepSequence", List.of(step));
    return Map.of("Tags", tags);
  }

  /** (0040,1003) Requested Procedure Priority uses STAT / HIGH / ROUTINE / MEDIUM / LOW. */
  static String dicomPriority(StudyPriority p) {
    return switch (p) {
      case STAT -> "STAT";
      case URGENT -> "HIGH";
      case ROUTINE -> "ROUTINE";
    };
  }
}
