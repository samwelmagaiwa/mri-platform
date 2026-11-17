package mnh.mri.his.source;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import mnh.mri.his.dto.HisOrderDto;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;

/**
 * Development stub — returns a fixed set of orders every poll cycle.
 * Upsert is idempotent so duplicates never accumulate.
 * Replace with JeevaHisOrderSource by setting his.source=jeeva.
 */
@Component
@ConditionalOnProperty(name = "his.source", havingValue = "stub", matchIfMissing = true)
public class StubHisOrderSource implements HisOrderSource {

    @Override
    public List<HisOrderDto> fetchNewOrders(Instant since) {
        LocalDate today = LocalDate.now();
        return List.of(
            new HisOrderDto("STUB-001", "A836344",   "MATHIAS BENEDICT", "CT", today, "ACC-STUB-001"),
            new HisOrderDto("STUB-002", "MRN-00042", "ALICE MWANGI",     "MR", today, "ACC-STUB-002"),
            new HisOrderDto("STUB-003", "MRN-00043", "JOHN KIMANI",      "US", today, "ACC-STUB-003"),
            new HisOrderDto("STUB-004", "MRN-00044", "SARAH NJOROGE",    "CT", today, "ACC-STUB-004"),
            new HisOrderDto("STUB-005", "MRN-00045", "PETER HASSAN",     "MR", today, "ACC-STUB-005")
        );
    }
}
