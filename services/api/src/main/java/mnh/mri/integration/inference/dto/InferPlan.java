package mnh.mri.integration.inference.dto;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonProperty;
import java.util.List;

/** Which AI functions fit a study, decided by the inference service from its DICOM tags. */
@JsonIgnoreProperties(ignoreUnknown = true)
public record InferPlan(
    @JsonProperty("orthanc_study_id") String orthancStudyId,
    @JsonProperty("modality")         String modality,
    @JsonProperty("regions")          List<String> regions,
    @JsonProperty("functions")        List<InferFunction> functions,
    @JsonProperty("reason")           String reason
) {}
