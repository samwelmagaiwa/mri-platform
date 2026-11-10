package mnh.mri.assignment.dto;

import jakarta.validation.constraints.NotNull;
import java.time.Instant;
import java.util.UUID;

public record AssignRequest(@NotNull UUID assignedToId, Instant dueAt, String notes) {}
