package mnh.mri.admin.dto;

import java.time.Instant;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import mnh.mri.auth.entity.User;

public record UserSummaryDto(
    UUID id,
    String username,
    String email,
    boolean active,
    Set<String> roles,
    Instant createdAt) {

  public static UserSummaryDto from(User u) {
    return new UserSummaryDto(
        u.getId(),
        u.getUsername(),
        u.getEmail(),
        u.isActive(),
        u.getRoles().stream().map(r -> r.getName()).collect(Collectors.toSet()),
        u.getCreatedAt());
  }
}
