package mnh.mri.his.source;

import java.time.LocalDate;
import java.util.List;
import mnh.mri.his.dto.HisOrderDto;

/**
 * Contract for reading orders from an HIS (Hospital Information System).
 * The implementation is chosen with {@code his.source}:
 *   noop  → NoopHisOrderSource  (default)
 *   jeeva → JeevaHisOrderSource (the hospital's HIS)
 */
public interface HisOrderSource {
    /** The radiology orders of one day, cancelled ones included. Throws when the HIS does not answer. */
    List<HisOrderDto> ordersFor(LocalDate day);
}
