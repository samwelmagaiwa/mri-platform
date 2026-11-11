package mnh.mri.admin.dto;

public record OrthancStudyPreviewDto(
    String orthancId,
    String patientName,
    String patientId,
    String studyDate,
    String description,
    String modality,
    boolean alreadyImported) {}
