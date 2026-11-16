package mnh.mri.dicom.token.dto;

import io.swagger.v3.oas.annotations.media.Schema;

@Schema(description = "A newly issued token. The secret is shown only in this response.")
public record IssuedDicomWebTokenDto(
    DicomWebTokenDto token,
    @Schema(description = "Bearer token for the DICOMweb endpoint; store it now, it cannot be shown again")
    String secret,
    @Schema(description = "Study Instance UID the token is limited to (launch tokens only)")
    String studyUid) {}
