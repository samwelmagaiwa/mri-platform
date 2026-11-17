package mnh.mri.his.source;

import java.time.Instant;
import java.util.List;
import mnh.mri.his.dto.HisOrderDto;

/**
 * Contract for fetching new orders from an HIS (Hospital Information System).
 * Swap the active implementation via {@code his.source} in application.yml:
 *   stub  → StubHisOrderSource  (dev, default)
 *   jeeva → JeevaHisOrderSource (production — implement when API details are known)
 */
public interface HisOrderSource {
    List<HisOrderDto> fetchNewOrders(Instant since);
}
