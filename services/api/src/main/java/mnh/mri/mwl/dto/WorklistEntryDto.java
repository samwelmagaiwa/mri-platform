package mnh.mri.mwl.dto;

import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;
import mnh.mri.mwl.entity.WorklistEntry;
import mnh.mri.mwl.entity.WorklistSource;
import mnh.mri.mwl.entity.WorklistStatus;
import mnh.mri.study.entity.StudyPriority;

public record WorklistEntryDto(
    UUID id,
    WorklistSource source,
    String sourceOrderId,
    String accessionNumber,
    String studyInstanceUid,
    String patientId,
    String patientName,
    LocalDate patientBirthDate,
    String patientSex,
    String modality,
    String stationAet,
    Instant scheduledStart,
    String procedureDescription,
    String referringPhysician,
    StudyPriority priority,
    WorklistStatus status,
    boolean visibleToScanners,
    UUID studyId,
    Instant createdAt,
    Instant completedAt,
    String cancelReason,
    String lastError,
    /** The cancelled entry this one was reinstated from; null for an original booking. */
    UUID reinstatedFromId,
    /** For a cancelled entry: a copy has already been reinstated (it cannot be reinstated again). */
    boolean reinstated) {

  public static WorklistEntryDto from(WorklistEntry e) {
    return from(e, false);
  }

  public static WorklistEntryDto from(WorklistEntry e, boolean reinstated) {
    return new WorklistEntryDto(
        e.getId(), e.getSource(), e.getSourceOrderId(), e.getAccessionNumber(),
        e.getStudyInstanceUid(), e.getPatientId(), e.getPatientName(), e.getPatientBirthDate(),
        e.getPatientSex(), e.getModality(), e.getStationAet(), e.getScheduledStart(),
        e.getProcedureDescription(), e.getReferringPhysician(), e.getPriority(), e.getStatus(),
        e.getOrthancWorklistId() != null && e.isOpen(), e.getStudyId(), e.getCreatedAt(),
        e.getCompletedAt(), e.getCancelReason(), e.getLastError(), e.getReinstatedFromId(), reinstated);
  }
}
