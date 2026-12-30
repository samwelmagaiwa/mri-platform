package mnh.mri.report.dto;

import java.time.Instant;
import java.util.List;
import java.util.UUID;
import mnh.mri.report.entity.Addendum;
import mnh.mri.report.entity.Report;
import mnh.mri.report.entity.ReportStatus;

public record ReportDto(
    UUID id,
    UUID studyId,
    UUID authorId,
    String authorUsername,
    ReportStatus status,
    long revision,
    String content,
    String impression,
    Instant signedAt,
    Instant createdAt,
    Instant updatedAt,
    List<AddendumDto> addenda) {

  public record AddendumDto(UUID id, String authorUsername, String content, Instant createdAt) {

    public static AddendumDto from(Addendum a) {
      return new AddendumDto(
          a.getId(), a.getAuthor().getUsername(), a.getContent(), a.getCreatedAt());
    }
  }

  public static ReportDto from(Report r, List<Addendum> addendaList) {
    return new ReportDto(
        r.getId(),
        r.getStudy().getId(),
        r.getAuthor().getId(),
        r.getAuthor().getUsername(),
        r.getStatus(),
        r.getRevision(),
        r.getContent(),
        r.getImpression(),
        r.getSignedAt(),
        r.getCreatedAt(),
        r.getUpdatedAt(),
        addendaList.stream().map(AddendumDto::from).toList());
  }
}
