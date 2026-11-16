package mnh.mri.integration.inference.dto;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonProperty;

/** One AI function as described by the inference service (GET /functions, POST /plan). */
@JsonIgnoreProperties(ignoreUnknown = true)
public record InferFunction(
    @JsonProperty("id")              String id,
    @JsonProperty("name")            String name,
    @JsonProperty("description")     String description,
    @JsonProperty("modality")        String modality,
    @JsonProperty("region")          String region,
    @JsonProperty("typical_minutes") String typicalMinutes,
    @JsonProperty("installed")       boolean installed,
    @JsonProperty("applicable")      Boolean applicable
) {}
