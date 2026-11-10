package mnh.mri.study.dto;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import mnh.mri.series.entity.Series;
import mnh.mri.study.entity.Study;
import mnh.mri.study.entity.StudyStatus;

public record StudyDetailDto(
    UUID id,
    String orthancId,
    String patientId,
    String patientName,
    LocalDate studyDate,
    String description,
    String accessionNumber,
    String modality,
    StudyStatus status,
    short seriesCount,
    int imageCount,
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

  public static StudyDetailDto from(Study s, List<Series> seriesList) {
    return new StudyDetailDto(
        s.getId(),
        s.getOrthancId(),
        s.getPatientId(),
        s.getPatientName(),
        s.getStudyDate(),
        s.getDescription(),
        s.getAccessionNumber(),
        s.getModality(),
        s.getStatus(),
        s.getSeriesCount(),
        s.getImageCount(),
        s.getReceivedAt(),
        s.getUpdatedAt(),
        seriesList.stream().map(SeriesDto::from).toList());
  }
}
