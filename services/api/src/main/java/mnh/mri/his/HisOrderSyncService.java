package mnh.mri.his;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import mnh.mri.his.dto.HisOrderDto;
import mnh.mri.his.source.HisOrderSource;
import mnh.mri.settings.SettingKey;
import mnh.mri.settings.SystemSettings;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;

@Service
public class HisOrderSyncService {

    private static final Logger log = LoggerFactory.getLogger(HisOrderSyncService.class);

    /** Unanswered days after which a run stops asking: the HIS is down, and scheduled jobs share one thread. */
    private static final int MAX_UNANSWERED_DAYS = 2;

    private final HisOrderSource source;
    private final HisOrderRepository repository;
    private final SystemSettings settings;
    private final ZoneId zone;

    public HisOrderSyncService(HisOrderSource source, HisOrderRepository repository, SystemSettings settings,
            @Value("${mwl.time-zone:Africa/Dar_es_Salaam}") String timeZone) {
        this.source = source;
        this.repository = repository;
        this.settings = settings;
        this.zone = ZoneId.of(timeZone);
    }

    /**
     * Reads today's orders, then the earlier days whose exams may still be waiting on the scanners, so that a
     * cancellation made after the order's day is seen too. Deliberately not one transaction: the HIS calls must
     * not hold a database connection, and one bad order must not roll back the others.
     */
    public void sync() {
        LocalDate today = LocalDate.now(zone);
        // An exam can wait this long after the day of its order; the extra day covers its start time
        LocalDate oldest = today.minusDays(settings.duration(SettingKey.MWL_EXPIRE_AFTER_HOURS).toDays() + 1);
        int upserted = 0;
        int unanswered = 0;
        for (LocalDate day = today; !day.isBefore(oldest) && unanswered < MAX_UNANSWERED_DAYS; day = day.minusDays(1)) {
            List<HisOrderDto> orders;
            try {
                orders = source.ordersFor(day);
            } catch (RuntimeException e) {
                unanswered++;
                log.warn("HIS sync: no answer for {}: {}", day, e.getMessage());
                continue;
            }
            orders.forEach(this::upsertOrder);
            upserted += orders.size();
        }
        if (upserted > 0) {
            log.info("HIS sync: upserted {} orders", upserted);
        }
    }

    private void upsertOrder(HisOrderDto dto) {
        HisOrder order = repository.findByExternalOrderId(dto.externalOrderId())
            .orElseGet(HisOrder::new);

        order.setExternalOrderId(dto.externalOrderId());
        order.setPatientId(dto.patientId());
        order.setPatientName(dto.patientName());
        order.setOrderedModality(dto.orderedModality().toUpperCase());
        order.setAccessionNumber(dto.accessionNumber());
        order.setScheduledDate(dto.scheduledDate());
        order.setSyncedAt(Instant.now());

        if (dto.cancelled()) {
            // Once the images are in, a late cancellation changes nothing
            if (order.getStatus() != HisOrderStatus.COMPLETED) {
                order.setStatus(HisOrderStatus.CANCELLED);
            }
        } else if (order.getStatus() == HisOrderStatus.CANCELLED) {
            order.setStatus(HisOrderStatus.SCHEDULED); // the HIS brought it back
        }

        try {
            repository.save(order);
        } catch (DataIntegrityViolationException e) {
            // The database's message can quote the row, patient name included: log the order number only
            log.warn("HIS order {} not stored: a required value is missing or too long", dto.externalOrderId());
        }
    }

    /**
     * Returns active orders for a patient on a given date, used for modality enforcement checks.
     */
    public List<HisOrder> findOrdersForPatient(String patientId, LocalDate date) {
        return repository.findByPatientIdAndScheduledDate(patientId, date);
    }

    /**
     * Checks whether a patient's paid modality matches the requested modality.
     * Logs a warning if mismatched; hard blocking will be enforced in V18.
     */
    public boolean checkModalityAllowed(String patientId, String requestedModality) {
        List<HisOrder> orders = findOrdersForPatient(patientId, LocalDate.now());
        if (orders.isEmpty()) {
            return true;
        }
        String requested = requestedModality.toUpperCase();
        boolean allowed = orders.stream()
            .anyMatch(o -> o.getOrderedModality().equalsIgnoreCase(requested)
                       && o.getStatus() != HisOrderStatus.CANCELLED);
        if (!allowed) {
            String paid = orders.stream()
                .filter(o -> o.getStatus() != HisOrderStatus.CANCELLED)
                .map(HisOrder::getOrderedModality)
                .findFirst().orElse("UNKNOWN");
            log.warn("Modality mismatch for patient {}: paid={} requested={} [soft enforcement — will block in V18]",
                patientId, paid, requested);
        }
        return allowed;
    }
}
