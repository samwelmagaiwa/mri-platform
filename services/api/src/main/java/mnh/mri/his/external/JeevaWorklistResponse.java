package mnh.mri.his.external;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import tools.jackson.databind.annotation.JsonDeserialize;
import java.util.List;

@JsonIgnoreProperties(ignoreUnknown = true)
public record JeevaWorklistResponse(
    int status,
    int total,
    @JsonDeserialize(using = JeevaOrderListDeserializer.class) List<JeevaWorklistItem> data
) {}
