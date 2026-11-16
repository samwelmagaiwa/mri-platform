package mnh.mri.integration.inference.dto;

import com.fasterxml.jackson.annotation.JsonProperty;
import java.util.List;

/**
 * Inference job submission. {@code models} is always an explicit list of AI function ids:
 * the API decides which models are switched on, and the inference service runs only those.
 */
public record InferRequest(
    @JsonProperty("orthanc_study_id") String orthancStudyId,
    @JsonProperty("model_name")       String modelName,
    @JsonProperty("model_version")    String modelVersion,
    @JsonProperty("job_id")           String jobId,
    @JsonProperty("models")           List<String> models
) {}
