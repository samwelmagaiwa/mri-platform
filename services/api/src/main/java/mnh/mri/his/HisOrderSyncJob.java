package mnh.mri.his;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
public class HisOrderSyncJob {

    private static final Logger log = LoggerFactory.getLogger(HisOrderSyncJob.class);

    private final HisOrderSyncService syncService;

    public HisOrderSyncJob(HisOrderSyncService syncService) {
        this.syncService = syncService;
    }

    @Scheduled(
        fixedDelayString   = "${his.sync.interval-ms:60000}",
        initialDelayString = "${his.sync.initial-delay-ms:10000}"
    )
    public void run() {
        try {
            syncService.sync();
        } catch (Exception e) {
            log.warn("HIS sync failed: {}", e.getMessage());
        }
    }
}
