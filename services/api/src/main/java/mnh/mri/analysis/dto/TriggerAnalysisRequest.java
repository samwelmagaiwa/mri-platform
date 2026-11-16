package mnh.mri.analysis.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.util.List;

@Schema(description = "Which AI models to run; omit or leave empty for every switched-on model")
public record TriggerAnalysisRequest(
    @Schema(example = "[\"lung-nodule-detection\"]") List<String> models) {}
