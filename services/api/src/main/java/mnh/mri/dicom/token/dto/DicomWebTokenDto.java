package mnh.mri.dicom.token.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;
import java.util.UUID;
import mnh.mri.dicom.token.entity.DicomWebToken;

@Schema(description = "A personal DICOMweb token (the secret itself is never returned again)")
public record DicomWebTokenDto(
    UUID id,
    String name,
    @Schema(description = "Last characters of the token, to tell tokens apart") String hint,
    Instant createdAt,
    Instant expiresAt,
    Instant lastUsedAt) {

  public static DicomWebTokenDto from(DicomWebToken t) {
    return new DicomWebTokenDto(
        t.getId(), t.getName(), t.getTokenHint(), t.getCreatedAt(), t.getExpiresAt(), t.getLastUsedAt());
  }
}
