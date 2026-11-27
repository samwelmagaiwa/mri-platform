package mnh.mri.research.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.Size;
import java.util.List;

@Schema(description = "Request a de-identified dataset for research")
public record SubmitResearchExportRequest(
    @Schema(example = "Glioma volumetry pilot") @NotBlank @Size(max = 160) String title,
    @Schema(description = "Research purpose and ethics approval reference")
    @NotBlank @Size(max = 4000) String purpose,
    @Schema(description = "Inclusion criteria, for the reviewer") @Size(max = 2000) String criteria,
    @Schema(description = "Studies to include: accession numbers, Study Instance UIDs or platform study ids",
        example = "[\"ACC-2026-00123\", \"1.2.840.113619.2.55.3.7\"]")
    @NotEmpty @Size(max = ResearchExportLimits.MAX_STUDIES) List<@NotBlank String> studies) {}
