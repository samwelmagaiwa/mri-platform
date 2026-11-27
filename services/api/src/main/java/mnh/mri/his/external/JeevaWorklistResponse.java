package mnh.mri.his.external;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import java.util.List;

@JsonIgnoreProperties(ignoreUnknown = true)
public record JeevaWorklistResponse(
    int status,
    int total,
    List<JeevaWorklistItem> data
) {}
