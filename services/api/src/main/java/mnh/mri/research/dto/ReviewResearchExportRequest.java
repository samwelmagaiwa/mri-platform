package mnh.mri.research.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.Size;

@Schema(description = "Administrator decision on a research export request")
public record ReviewResearchExportRequest(
    @Schema(description = "true = approve and start the export, false = reject") boolean approve,
    @Schema(description = "Reason or note, shown to the requester") @Size(max = 2000) String comment) {}
