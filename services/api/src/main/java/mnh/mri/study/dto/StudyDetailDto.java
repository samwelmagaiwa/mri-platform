package mnh.mri.study.dto;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import mnh.mri.config.PhiMasker;
import mnh.mri.fhir.FhirPatientDto;
import mnh.mri.series.entity.Series;
import mnh.mri.study.entity.Study;
import mnh.mri.study.entity.StudyStatus;

public record StudyDetailDto(
    UUID id,
    String orthancId,
    String studyInstanceUid,
    String patientId,
    String patientName,
    LocalDate studyDate,
    String description,
    String accessionNumber,
    String modality,
    StudyStatus status,
    short seriesCount,
    int imageCount,
    boolean fhirAvailable,
    FhirPatientDto fhirPatient,
    Instant receivedAt,
    Instant updatedAt,
    List<SeriesDto> series) {

  public record SeriesDto(
      UUID id,
      String orthancId,
      Short seriesNumber,
      String description,
      String modality,
      short imageCount) {

    public static SeriesDto from(Series s) {
      return new SeriesDto(
          s.getId(),
          s.getOrthancId(),
          s.getSeriesNumber(),
          s.getDescription(),
          s.getModality(),
          s.getImageCount());
    }
  }

  public static StudyDetailDto from(Study s, List<Series> seriesList, FhirPatientDto fhirPatient) {
    return new StudyDetailDto(
        s.getId(),
        s.getOrthancId(),
        s.getStudyInstanceUid(),
        s.getPatientId(),
        s.getPatientName(),
        s.getStudyDate(),
        s.getDescription(),
        s.getAccessionNumber(),
        s.getModality(),
        s.getStatus(),
        s.getSeriesCount(),
        s.getImageCount(),
        s.isFhirAvailable(),
        fhirPatient,
        s.getReceivedAt(),
        s.getUpdatedAt(),
        seriesList.stream().map(SeriesDto::from).toList());
  }

  public StudyDetailDto masked(PhiMasker masker) {
    FhirPatientDto maskedFhir = fhirPatient == null ? null
        : new FhirPatientDto(
            masker.maskMrn(fhirPatient.id()),
            masker.maskName(fhirPatient.name()),
            fhirPatient.birthDate(),
            fhirPatient.gender());
    return new StudyDetailDto(
        id, orthancId, studyInstanceUid,
        masker.maskMrn(patientId),
        masker.maskName(patientName),
        studyDate, description, accessionNumber, modality, status,
        seriesCount, imageCount, fhirAvailable, maskedFhir,
        receivedAt, updatedAt, series);
  }
}
