package mnh.mri.his.report;

import java.time.LocalDate;
import java.util.Optional;

/**
 * Where the reports of HIS orders are read from.
 *
 * <p>No implementation exists yet: the Jeeva HIS has not published its report API. Until a component implements this,
 * {@link HisReportController} answers {@code NOT_CONNECTED}. To connect Jeeva, add one component that implements
 * this interface; the endpoint, the access rules, the audit record and the worklist already work with it.
 */
public interface HisReportSource {

    /**
     * The report of one ordered test, or empty when the HIS has none for it.
     *
     * @param orderNumber checked by the caller to be letters, digits, dots, underscores and hyphens only
     * @param testCode    which test of the order, or null; checked like the order number
     * @param orderDate   the day of the order, or null
     * @throws RuntimeException when the HIS cannot be read, so that it is not mistaken for "no report"
     */
    Optional<HisReport> find(String orderNumber, String testCode, LocalDate orderDate);
}
