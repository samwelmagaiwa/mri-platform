package mnh.mri.integration.inference.dto;

import com.fasterxml.jackson.annotation.JsonProperty;
import java.util.List;

public record InferJobResult(
    @JsonProperty("job_id")            String jobId,
    @JsonProperty("status")            String status,
    @JsonProperty("model_name")        String modelName,
    @JsonProperty("model_version")     String modelVersion,
    @JsonProperty("orthanc_study_id")  String orthancStudyId,
    @JsonProperty("requested_at")      String requestedAt,
    @JsonProperty("completed_at")      String completedAt,
    @JsonProperty("suggested_regions") List<InferRegion> suggestedRegions,
    @JsonProperty("error_message")     String errorMessage
) {}
