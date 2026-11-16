package mnh.mri.aimodel.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotNull;

@Schema(description = "Switch an AI model on or off")
public record UpdateAiModelRequest(@NotNull Boolean enabled) {}
