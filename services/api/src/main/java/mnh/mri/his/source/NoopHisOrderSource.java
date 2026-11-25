package mnh.mri.his.source;

import java.time.Instant;
import java.util.Collections;
import java.util.List;
import mnh.mri.his.dto.HisOrderDto;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;

/**
 * Default no-op source used when no HIS is configured (his.source is unset or unknown).
 * Returns an empty order list so the sync pipeline starts cleanly without mock data.
 * To use the Jeeva HIS API set his.source=jeeva in application properties or .env.
 */
@Component
@ConditionalOnProperty(name = "his.source", havingValue = "noop", matchIfMissing = true)
public class NoopHisOrderSource implements HisOrderSource {

    private static final Logger log = LoggerFactory.getLogger(NoopHisOrderSource.class);

    @Override
    public List<HisOrderDto> fetchNewOrders(Instant since) {
        log.debug("HIS source not configured — skipping sync. Set his.source=jeeva to enable.");
        return Collections.emptyList();
    }
}
