package mnh.mri.settings;

import java.time.Instant;
import java.util.Arrays;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import mnh.mri.audit.AuditService;
import mnh.mri.auth.entity.User;
import mnh.mri.auth.repository.UserRepository;
import mnh.mri.settings.SystemSettingsDtos.SettingDto;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Listing and changing the hospital policy settings (System Settings page). */
@Service
public class SystemSettingsAdminService {

  private static final Logger log = LoggerFactory.getLogger(SystemSettingsAdminService.class);

  /** One or more submitted values are invalid; nothing was saved. Keys are setting keys. */
  public static class InvalidSettingsException extends RuntimeException {
    private final Map<String, String> fields;

    public InvalidSettingsException(Map<String, String> fields) {
      super("Some settings are not valid; nothing was saved");
      this.fields = Map.copyOf(fields);
    }

    public Map<String, String> fields() {
      return fields;
    }
  }

  private final SystemSettingRepository repo;
  private final SystemSettings settings;
  private final UserRepository users;
  private final AuditService audit;

  public SystemSettingsAdminService(SystemSettingRepository repo, SystemSettings settings, UserRepository users,
      AuditService audit) {
    this.repo = repo;
    this.settings = settings;
    this.users = users;
    this.audit = audit;
  }

  @Transactional(readOnly = true)
  public List<SettingDto> list() {
    Map<String, SystemSetting> rows = repo.findAll().stream()
        .collect(Collectors.toMap(SystemSetting::getKey, Function.identity()));
    Map<UUID, String> names = new HashMap<>();
    return Arrays.stream(SettingKey.values()).map(k -> {
      SystemSetting row = rows.get(k.name());
      boolean customised = settings.isCustomised(k);
      String by = customised && row != null && row.getUpdatedBy() != null
          ? names.computeIfAbsent(row.getUpdatedBy(),
              id -> users.findById(id).map(User::getUsername).orElse(null))
          : null;
      return new SettingDto(k.name(), k.category.name(), k.category.label, k.label, k.description, k.type.name(),
          k.type.unit, settings.value(k), settings.defaultValue(k), customised, k.min, k.max,
          customised && row != null ? row.getUpdatedAt() : null, by);
    }).toList();
  }

  /**
   * Applies the submitted values: all are checked first and nothing is saved if any is invalid.
   * A null or default value removes the customisation. Each actual change is audited.
   */
  @Transactional
  public List<SettingDto> update(Map<String, String> submitted, UUID userId) {
    if (submitted == null || submitted.isEmpty()) {
      return list();
    }
    Map<String, String> errors = new LinkedHashMap<>();
    Map<SettingKey, Optional<String>> changes = new LinkedHashMap<>();
    submitted.forEach((name, raw) -> {
      SettingKey key;
      try {
        key = SettingKey.valueOf(name);
      } catch (IllegalArgumentException e) {
        errors.put(name, "Unknown setting");
        return;
      }
      if (raw == null) {
        changes.put(key, Optional.empty());
        return;
      }
      try {
        String v = SystemSettings.normalize(key, raw);
        changes.put(key, v.equals(settings.defaultValue(key)) ? Optional.empty() : Optional.of(v));
      } catch (IllegalArgumentException e) {
        errors.put(name, e.getMessage());
      }
    });
    if (!errors.isEmpty()) {
      throw new InvalidSettingsException(errors);
    }

    Instant now = Instant.now();
    changes.forEach((key, value) -> {
      String before = settings.value(key);
      if (value.isEmpty()) {
        if (repo.existsById(key.name())) {
          repo.deleteById(key.name());
        }
      } else {
        SystemSetting row = repo.findById(key.name()).orElseGet(SystemSetting::new);
        row.setKey(key.name());
        row.setValue(value.get());
        row.setUpdatedAt(now);
        row.setUpdatedBy(userId);
        repo.save(row);
      }
      String after = value.orElseGet(() -> settings.defaultValue(key));
      if (!Objects.equals(before, after)) {
        audit.log(value.isEmpty() ? "SYSTEM_SETTING_RESET" : "SYSTEM_SETTING_CHANGED", "SUCCESS", userId,
            "system_setting", key.name(), null, null);
        log.info("Setting {} changed by {}: '{}' -> '{}'", key, userId, before, after);
      }
    });
    repo.flush();
    settings.reload();
    return list();
  }
}
