package mnh.mri.study.dto;

import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;
import mnh.mri.config.PhiMasker;
import mnh.mri.study.entity.Study;
import mnh.mri.study.entity.StudyPriority;
import mnh.mri.study.entity.StudyStatus;

public record StudySummaryDto(
    UUID id,
    String orthancId,
    String studyInstanceUid,
    String patientId,
    String patientName,
    LocalDate studyDate,
    String description,
    String modality,
    StudyStatus status,
    StudyPriority priority,
    short seriesCount,
    int imageCount,
    Instant receivedAt) {

  public static StudySummaryDto from(Study s) {
    return new StudySummaryDto(
        s.getId(),
        s.getOrthancId(),
        s.getStudyInstanceUid(),
        s.getPatientId(),
        s.getPatientName(),
        s.getStudyDate(),
        s.getDescription(),
        s.getModality(),
        s.getStatus(),
        s.getPriority() != null ? s.getPriority() : StudyPriority.ROUTINE,
        s.getSeriesCount(),
        s.getImageCount(),
        s.getReceivedAt());
  }

  public StudySummaryDto masked(PhiMasker masker) {
    return new StudySummaryDto(
        id, orthancId, studyInstanceUid,
        masker.maskMrn(patientId),
        masker.maskName(patientName),
        studyDate, description, modality, status, priority,
        seriesCount, imageCount, receivedAt);
  }
}
