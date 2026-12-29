package mnh.mri.settings;

import java.time.Duration;
import java.util.Arrays;
import java.util.EnumMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.UnaryOperator;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.env.Environment;
import org.springframework.stereotype.Service;

/**
 * Current value of each hospital policy setting: the value an admin saved on the System Settings
 * page, otherwise the default from {@code .env} / application.yml. Values are cached in memory and
 * reloaded after every change, so consumers can read them on each use and pick up changes at once.
 */
@Service
public class SystemSettings {

  private static final Logger log = LoggerFactory.getLogger(SystemSettings.class);
  private static final Pattern EMAIL =
      Pattern.compile("^[A-Za-z0-9._%+'-]+@[A-Za-z0-9-]+(\\.[A-Za-z0-9-]+)*\\.[A-Za-z]{2,}$");
  private static final Pattern CONTROL = Pattern.compile("\\p{Cntrl}");

  private final SystemSettingRepository repo;
  private final UnaryOperator<String> properties;
  private volatile Map<SettingKey, String> overrides;

  @Autowired
  public SystemSettings(SystemSettingRepository repo, Environment env) {
    this(repo, env::getProperty);
  }

  SystemSettings(SystemSettingRepository repo, UnaryOperator<String> properties) {
    this.repo = repo;
    this.properties = properties;
  }

  /** Fixed values for tests and tools: the given overrides plus the built-in defaults; no database. */
  public static SystemSettings fixed(Map<SettingKey, String> values) {
    SystemSettings s = new SystemSettings(null, p -> null);
    Map<SettingKey, String> m = new EnumMap<>(SettingKey.class);
    values.forEach((k, v) -> m.put(k, normalize(k, v)));
    s.overrides = m;
    return s;
  }

  public static SystemSettings defaults() {
    return fixed(Map.of());
  }

  // ── Reading ──────────────────────────────────────────────────────────────

  public String text(SettingKey key) {
    return value(key);
  }

  public long number(SettingKey key) {
    return Long.parseLong(value(key));
  }

  /** A MINUTES / HOURS / DAYS setting as a duration. */
  public Duration duration(SettingKey key) {
    long n = number(key);
    return switch (key.type) {
      case MINUTES -> Duration.ofMinutes(n);
      case HOURS -> Duration.ofHours(n);
      case DAYS -> Duration.ofDays(n);
      default -> throw new IllegalArgumentException(key + " is not a duration");
    };
  }

  public List<String> emails(SettingKey key) {
    String v = value(key);
    return v.isEmpty() ? List.of() : Arrays.asList(v.split(", "));
  }

  /** Current value, normalised. */
  public String value(SettingKey key) {
    String saved = overrides().get(key);
    return saved != null ? saved : defaultValue(key);
  }

  public boolean isCustomised(SettingKey key) {
    return overrides().containsKey(key);
  }

  /** The .env / application.yml default, or the built-in fallback if that is missing or invalid. */
  public String defaultValue(SettingKey key) {
    String raw = properties.apply(key.property);
    if (raw == null) {
      return key.fallback;
    }
    try {
      return normalize(key, raw);
    } catch (IllegalArgumentException e) {
      log.warn("Ignoring invalid {} default '{}' ({}); using {}", key.property, raw, e.getMessage(), key.fallback);
      return key.fallback;
    }
  }

  /** Re-reads saved values; call after a change. */
  public void reload() {
    if (repo == null) {
      return;
    }
    Map<SettingKey, String> m = new EnumMap<>(SettingKey.class);
    for (SystemSetting row : repo.findAll()) {
      if (row.getKey().startsWith("backup.")) {
        continue; // JSON documents that BackupService reads itself
      }
      try {
        SettingKey key = SettingKey.valueOf(row.getKey());
        m.put(key, normalize(key, row.getValue()));
      } catch (IllegalArgumentException e) {
        log.warn("Ignoring stored setting {} = '{}': {}", row.getKey(), row.getValue(), e.getMessage());
      }
    }
    overrides = m;
  }

  private Map<SettingKey, String> overrides() {
    Map<SettingKey, String> m = overrides;
    if (m == null) {
      synchronized (this) {
        if (overrides == null) {
          reload();
          if (overrides == null) {
            overrides = Map.of();
          }
        }
        m = overrides;
      }
    }
    return m;
  }

  // ── Validation (shared by the page and the .env defaults) ────────────────

  /**
   * Checks a value against the setting's type and limits and returns it in canonical form.
   *
   * @throws IllegalArgumentException with a message fit to show the admin
   */
  public static String normalize(SettingKey key, String raw) {
    String v = raw == null ? "" : raw.trim();
    switch (key.type) {
      case TEXT -> {
        v = v.replaceAll("\\s+", " ");
        if (CONTROL.matcher(v).find()) {
          throw new IllegalArgumentException("Must not contain control characters");
        }
        if (v.length() < key.min || v.length() > key.max) {
          throw new IllegalArgumentException("Must be " + key.min + " to " + key.max + " characters");
        }
        return v;
      }
      case MINUTES, HOURS, DAYS -> {
        long n;
        try {
          n = Long.parseLong(v);
        } catch (NumberFormatException e) {
          throw new IllegalArgumentException("Must be a whole number of " + key.type.unit);
        }
        if (n < key.min || n > key.max) {
          throw new IllegalArgumentException("Must be between " + key.min + " and " + key.max + " " + key.type.unit);
        }
        return Long.toString(n);
      }
      case EMAIL_LIST -> {
        Set<String> emails = new LinkedHashSet<>();
        for (String part : v.split("[,;\\s]+")) {
          if (part.isEmpty()) {
            continue;
          }
          if (!EMAIL.matcher(part).matches()) {
            throw new IllegalArgumentException("Not a valid email address: " + part);
          }
          emails.add(part.toLowerCase(java.util.Locale.ROOT));
        }
        if (emails.size() > key.max) {
          throw new IllegalArgumentException("At most " + key.max + " addresses");
        }
        return String.join(", ", emails);
      }
      default -> throw new IllegalStateException("Unhandled type " + key.type);
    }
  }
}
