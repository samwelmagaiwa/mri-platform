package mnh.mri.aimodel.dto;

import com.fasterxml.jackson.annotation.JsonProperty;
import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;
import mnh.mri.aimodel.entity.AiModel;
import mnh.mri.integration.inference.dto.InferFunction;

/**
 * An AI function: what it does (from the inference catalogue) plus its administrator switch.
 * {@code typical_minutes} keeps the inference service's field name the viewer already reads.
 */
@Schema(description = "AI model (function) with its on/off switch and caution label")
public record AiModelDto(
    String id,
    String name,
    String description,
    String modality,
    String region,
    @JsonProperty("typical_minutes") String typicalMinutes,
    @Schema(description = "Model files are present on the inference server") boolean installed,
    @Schema(description = "Fits the study (only in per-study lists; null otherwise)") Boolean applicable,
    @Schema(description = "Switched on by an administrator; switched-off models cannot run") boolean enabled,
    @Schema(description = "Not clinically validated — shown with a caution label") boolean experimental,
    String caution,
    Instant updatedAt) {

  public static AiModelDto of(AiModel m, InferFunction f, Boolean applicable) {
    return new AiModelDto(
        m.getId(),
        f != null && f.name() != null ? f.name() : m.getName(),
        f != null ? f.description() : null,
        f != null ? f.modality() : null,
        f != null ? f.region() : null,
        f != null ? f.typicalMinutes() : null,
        f != null && f.installed(),
        applicable,
        m.isEnabled(),
        m.isExperimental(),
        m.getCaution(),
        m.getUpdatedAt());
  }
}
