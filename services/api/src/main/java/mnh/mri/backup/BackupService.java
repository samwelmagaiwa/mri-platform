package mnh.mri.backup;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import mnh.mri.audit.AuditService;
import mnh.mri.auth.entity.User;
import mnh.mri.auth.repository.UserRepository;
import mnh.mri.backup.BackupDtos.BackupView;
import mnh.mri.backup.BackupDtos.PendingRun;
import mnh.mri.backup.BackupDtos.Scope;
import mnh.mri.settings.SystemSetting;
import mnh.mri.settings.SystemSettingRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.json.JsonMapper;

/**
 * The backup schedule, the request for a manual run, and what the agent reported: three rows of
 * {@code system_settings}, each with one writer. The API writes the schedule and the request, the agent the status.
 * The API never runs a backup itself, so a web account cannot run anything on the server.
 */
@Service
public class BackupService {

  static final String CONFIG_KEY = "backup.config";
  static final String REQUEST_KEY = "backup.request";
  static final String STATUS_KEY = "backup.status";

  /** The agent reports every 5 minutes, except while a run keeps it busy. */
  static final Duration AGENT_SILENT_AFTER = Duration.ofMinutes(15);
  static final Duration RUN_MAY_TAKE = Duration.ofHours(12);

  private static final Logger log = LoggerFactory.getLogger(BackupService.class);
  private static final JsonMapper JSON = JsonMapper.builder()
      .disable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
      .build();

  private final SystemSettingRepository rows;
  private final UserRepository users;
  private final AuditService audit;
  private final Clock clock;

  @Autowired
  public BackupService(SystemSettingRepository rows, UserRepository users, AuditService audit) {
    this(rows, users, audit, Clock.systemUTC());
  }

  BackupService(SystemSettingRepository rows, UserRepository users, AuditService audit, Clock clock) {
    this.rows = rows;
    this.users = users;
    this.audit = audit;
    this.clock = clock;
  }

  @Transactional(readOnly = true)
  public BackupView view() {
    Optional<SystemSetting> saved = rows.findById(CONFIG_KEY);
    Optional<BackupConfig> config = saved.flatMap(row -> parse(row, BackupConfig.class));
    BackupStatus status = status();
    return new BackupView(
        config.orElseGet(BackupConfig::defaults),
        config.isPresent(),
        config.isPresent() ? saved.get().getUpdatedAt() : null,
        config.isPresent() ? username(saved.get().getUpdatedBy()) : null,
        status,
        isOnline(status),
        pending(status).orElse(null));
  }

  @Transactional
  public BackupView save(BackupConfig config, UUID userId, String ip, String userAgent) {
    write(CONFIG_KEY, config, userId);
    audit.log("BACKUP_SETTINGS_CHANGED", "SUCCESS", userId, "backup", CONFIG_KEY, ip, userAgent,
        Map.of("records", describe(config.records()), "images", describe(config.images()),
            "keep", config.keepDays() + " days, at least " + config.keepCount()));
    return view();
  }

  @Transactional
  public BackupView requestRun(Scope scope, UUID userId, String ip, String userAgent) {
    BackupStatus status = status();
    if (!isOnline(status)) {
      throw new ResponseStatusException(HttpStatus.CONFLICT,
          "The backup service on the server has not reported for 15 minutes. It is not installed or not running.");
    }
    if (status.running() != null || pending(status).isPresent()) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, "A backup is already running or waiting to start.");
    }
    String what = scope.name().toLowerCase(Locale.ROOT);
    PendingRun request = new PendingRun(UUID.randomUUID().toString(), what, username(userId), now());
    write(REQUEST_KEY, request, userId);
    audit.log("BACKUP_REQUESTED", "SUCCESS", userId, "backup", request.id(), ip, userAgent, Map.of("what", what));
    return view();
  }

  private BackupStatus status() {
    return rows.findById(STATUS_KEY)
        .flatMap(row -> parse(row, BackupStatus.class))
        .orElseGet(BackupStatus::none);
  }

  private boolean isOnline(BackupStatus status) {
    if (within(status.agentSeenAt(), AGENT_SILENT_AFTER)) {
      return true;
    }
    return status.running() != null && within(status.running().startedAt(), RUN_MAY_TAKE);
  }

  private boolean within(OffsetDateTime time, Duration age) {
    return time != null && time.toInstant().isAfter(Instant.now(clock).minus(age));
  }

  private Optional<PendingRun> pending(BackupStatus status) {
    return rows.findById(REQUEST_KEY)
        .flatMap(row -> parse(row, PendingRun.class))
        .filter(request -> !request.id().equals(status.lastRequestId()))
        // A request the agent never took (it was down) stops blocking new ones.
        .filter(request -> within(request.requestedAt(), RUN_MAY_TAKE));
  }

  private <T> Optional<T> parse(SystemSetting row, Class<T> type) {
    try {
      return Optional.of(JSON.readValue(row.getValue(), type));
    } catch (JacksonException e) {
      log.warn("Ignoring unreadable {}: {}", row.getKey(), e.getOriginalMessage());
      return Optional.empty();
    }
  }

  private void write(String key, Object value, UUID userId) {
    SystemSetting row = rows.findById(key).orElseGet(SystemSetting::new);
    row.setKey(key);
    row.setValue(JSON.writeValueAsString(value));
    row.setUpdatedAt(Instant.now(clock));
    row.setUpdatedBy(userId);
    rows.save(row);
  }

  private OffsetDateTime now() {
    return OffsetDateTime.now(clock);
  }

  private String username(UUID userId) {
    return userId == null ? null : users.findById(userId).map(User::getUsername).orElse(null);
  }

  private static String describe(BackupConfig.Plan plan) {
    if (!plan.enabled()) {
      return "off";
    }
    String when = switch (plan.frequency()) {
      case DAILY -> "daily";
      case WEEKLY -> "weekly on day " + plan.weekday();
      case MONTHLY -> "monthly on day " + plan.monthDay();
    };
    return when + " at " + plan.time();
  }
}
