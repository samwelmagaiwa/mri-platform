package mnh.mri.mwl.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

@Schema(description = "Cancel a booked examination (a reason is required for the audit trail)")
public record CancelWorklistEntryRequest(@NotBlank @Size(max = 500) String reason) {}
