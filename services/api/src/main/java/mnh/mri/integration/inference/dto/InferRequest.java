package mnh.mri.integration.inference.dto;

import com.fasterxml.jackson.annotation.JsonProperty;

public record InferRequest(
    @JsonProperty("orthanc_study_id") String orthancStudyId,
    @JsonProperty("model_name")       String modelName,
    @JsonProperty("model_version")    String modelVersion,
    @JsonProperty("job_id")           String jobId
) {}
