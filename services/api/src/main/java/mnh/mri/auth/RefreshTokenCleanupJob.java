package mnh.mri.auth;

import java.time.Instant;
import mnh.mri.auth.repository.RefreshTokenRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

@Component
public class RefreshTokenCleanupJob {

  private static final Logger log = LoggerFactory.getLogger(RefreshTokenCleanupJob.class);

  private final RefreshTokenRepository repo;

  public RefreshTokenCleanupJob(RefreshTokenRepository repo) {
    this.repo = repo;
  }

  @Scheduled(cron = "0 0 3 * * *") // 03:00 every day
  @Transactional
  public void purgeExpired() {
    repo.deleteExpiredBefore(Instant.now());
    log.info("Expired refresh tokens purged");
  }
}
