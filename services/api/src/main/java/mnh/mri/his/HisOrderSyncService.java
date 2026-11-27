package mnh.mri.his;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import mnh.mri.his.dto.HisOrderDto;
import mnh.mri.his.source.HisOrderSource;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class HisOrderSyncService {

    private static final Logger log = LoggerFactory.getLogger(HisOrderSyncService.class);

    private final HisOrderSource source;
    private final HisOrderRepository repository;

    private volatile Instant lastSync = Instant.EPOCH;

    public HisOrderSyncService(HisOrderSource source, HisOrderRepository repository) {
        this.source = source;
        this.repository = repository;
    }

    @Transactional
    public void sync() {
        Instant since = lastSync;
        List<HisOrderDto> orders = source.fetchNewOrders(since);
        int upserted = 0;
        for (HisOrderDto dto : orders) {
            upsertOrder(dto);
            upserted++;
        }
        lastSync = Instant.now();
        if (upserted > 0) {
            log.info("HIS sync: upserted {} orders (since={})", upserted, since);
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

        if (order.getId() == null) {
            order.setStatus(HisOrderStatus.SCHEDULED);
        }

        repository.save(order);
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
