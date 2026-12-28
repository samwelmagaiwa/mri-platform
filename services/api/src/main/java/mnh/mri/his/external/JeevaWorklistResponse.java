package mnh.mri.his.external;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import java.util.List;

/**
 * Only {@code data} matters. The two counters are boxed so that an answer without them is still read: Jackson 3
 * refuses a missing value for an {@code int}.
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record JeevaWorklistResponse(
    Integer status,
    Integer total,
    List<JeevaWorklistItem> data
) {}
