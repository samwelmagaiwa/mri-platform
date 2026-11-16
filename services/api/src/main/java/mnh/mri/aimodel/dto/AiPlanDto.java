package mnh.mri.aimodel.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.util.List;

/** The AI models that can be run on one study: applicable to it AND switched on. */
@Schema(description = "AI models available for a study")
public record AiPlanDto(
    String modality,
    List<String> regions,
    @Schema(description = "Why nothing can run (no model fits, or all fitting models are off)")
    String reason,
    List<AiModelDto> functions) {}
