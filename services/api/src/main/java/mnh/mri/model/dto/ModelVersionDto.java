package mnh.mri.model.dto;

import java.time.Instant;
import java.util.UUID;
import mnh.mri.model.entity.ModelVersion;

public record ModelVersionDto(
    UUID id,
    String name,
    String version,
    String description,
    String status,
    UUID createdBy,
    UUID approvedBy,
    Instant createdAt,
    Instant updatedAt
) {
  public static ModelVersionDto from(ModelVersion mv) {
    return new ModelVersionDto(
        mv.getId(),
        mv.getName(),
        mv.getVersion(),
        mv.getDescription(),
        mv.getStatus().name(),
        mv.getCreatedBy(),
        mv.getApprovedBy(),
        mv.getCreatedAt(),
        mv.getUpdatedAt());
  }
}
