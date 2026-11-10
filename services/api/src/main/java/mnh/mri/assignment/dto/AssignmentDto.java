package mnh.mri.assignment.dto;

import java.time.Instant;
import java.util.UUID;
import mnh.mri.assignment.entity.Assignment;

public record AssignmentDto(
    UUID id,
    UUID studyId,
    UUID assignedToId,
    String assignedToUsername,
    UUID assignedById,
    String assignedByUsername,
    Instant assignedAt,
    Instant dueAt,
    String notes) {

  public static AssignmentDto from(Assignment a) {
    return new AssignmentDto(
        a.getId(),
        a.getStudy().getId(),
        a.getAssignedTo().getId(),
        a.getAssignedTo().getUsername(),
        a.getAssignedBy().getId(),
        a.getAssignedBy().getUsername(),
        a.getAssignedAt(),
        a.getDueAt(),
        a.getNotes());
  }
}
