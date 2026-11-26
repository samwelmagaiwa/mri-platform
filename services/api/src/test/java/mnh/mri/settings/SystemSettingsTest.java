package mnh.mri.settings;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import mnh.mri.audit.AuditService;
import mnh.mri.auth.entity.User;
import mnh.mri.auth.repository.UserRepository;
import mnh.mri.settings.SystemSettingsAdminService.InvalidSettingsException;
import mnh.mri.settings.SystemSettingsDtos.SettingDto;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class SystemSettingsTest {

  /** The system_settings table, in memory. */
  private final Map<String, SystemSetting> table = new HashMap<>();
  private final Map<String, String> env = new HashMap<>();
  private SystemSettingRepository repo;
  private AuditService audit;
  private SystemSettings settings;
  private SystemSettingsAdminService admin;
  private final UUID adminId = UUID.randomUUID();

  @BeforeEach
  void setUp() {
    repo = mock(SystemSettingRepository.class);
    when(repo.findAll()).thenAnswer(inv -> new ArrayList<>(table.values()));
    when(repo.findById(anyString())).thenAnswer(inv -> Optional.ofNullable(table.get((String) inv.getArgument(0))));
    when(repo.existsById(anyString())).thenAnswer(inv -> table.containsKey((String) inv.getArgument(0)));
    when(repo.save(any())).thenAnswer(inv -> {
      SystemSetting s = inv.getArgument(0);
      table.put(s.getKey(), s);
      return s;
    });
    org.mockito.Mockito.doAnswer(inv -> table.remove((String) inv.getArgument(0))).when(repo).deleteById(anyString());
    audit = mock(AuditService.class);
    UserRepository users = mock(UserRepository.class);
    User u = new User();
    u.setId(adminId);
    u.setUsername("admin");
    when(users.findById(adminId)).thenReturn(Optional.of(u));
    settings = new SystemSettings(repo, env::get);
    admin = new SystemSettingsAdminService(repo, settings, users, audit);
  }

  private Map<String, String> values(Object... kv) {
    Map<String, String> m = new LinkedHashMap<>();
    for (int i = 0; i < kv.length; i += 2) {
      m.put(kv[i].toString(), (String) kv[i + 1]);
    }
    return m;
  }

  // ── Reading ────────────────────────────────────────────────────────────────

  @Test
  void defaultsComeFromEnvAndAnInvalidEnvValueFallsBackSafely() {
    env.put("hospital.name", "  Muhimbili   National Hospital - Mloganzila ");
    env.put("critical.ack-minutes.critical", "0"); // below the minimum of 5

    assertThat(settings.text(SettingKey.HOSPITAL_NAME)).isEqualTo("Muhimbili National Hospital - Mloganzila");
    assertThat(settings.number(SettingKey.CRITICAL_ACK_MINUTES)).isEqualTo(60);
    assertThat(settings.duration(SettingKey.MWL_EXPIRE_AFTER_HOURS)).isEqualTo(Duration.ofHours(36));
    assertThat(settings.duration(SettingKey.CRITICAL_LINK_VALID_DAYS)).isEqualTo(Duration.ofDays(7));
    assertThat(settings.emails(SettingKey.CRITICAL_ESCALATION_EMAILS)).isEmpty();
    assertThat(settings.isCustomised(SettingKey.HOSPITAL_NAME)).isFalse();
  }

  @Test
  void aSavedValueWinsAndTakesEffectImmediately() {
    admin.update(values(SettingKey.CRITICAL_ACK_MINUTES, "30",
        SettingKey.CRITICAL_ESCALATION_EMAILS, "Duty@MNH.go.tz; hod@mnh.go.tz duty@mnh.go.tz"), adminId);

    assertThat(settings.duration(SettingKey.CRITICAL_ACK_MINUTES)).isEqualTo(Duration.ofMinutes(30));
    assertThat(settings.emails(SettingKey.CRITICAL_ESCALATION_EMAILS))
        .containsExactly("duty@mnh.go.tz", "hod@mnh.go.tz");
    assertThat(settings.isCustomised(SettingKey.CRITICAL_ACK_MINUTES)).isTrue();
    verify(audit).log(eq("SYSTEM_SETTING_CHANGED"), eq("SUCCESS"), eq(adminId), eq("system_setting"),
        eq("CRITICAL_ACK_MINUTES"), any(), any());
  }

  @Test
  void fixedSettingsForTestsUseDefaultsPlusOverrides() {
    SystemSettings s = SystemSettings.fixed(Map.of(SettingKey.MWL_PUBLISH_AHEAD_DAYS, "3"));
    assertThat(s.number(SettingKey.MWL_PUBLISH_AHEAD_DAYS)).isEqualTo(3);
    assertThat(s.number(SettingKey.MWL_EXPIRE_AFTER_HOURS)).isEqualTo(36);
    assertThat(SystemSettings.defaults().text(SettingKey.HOSPITAL_NAME)).isEqualTo("Muhimbili National Hospital");
  }

  // ── Validation ─────────────────────────────────────────────────────────────

  @Test
  void valuesOutsideTheirLimitsAreRejectedWithClearMessages() {
    assertThatThrownBy(() -> SystemSettings.normalize(SettingKey.CRITICAL_ACK_MINUTES, "4"))
        .hasMessage("Must be between 5 and 1440 minutes");
    assertThatThrownBy(() -> SystemSettings.normalize(SettingKey.MWL_EXPIRE_AFTER_HOURS, "1.5"))
        .hasMessage("Must be a whole number of hours");
    assertThatThrownBy(() -> SystemSettings.normalize(SettingKey.HOSPITAL_NAME, "X"))
        .hasMessage("Must be 2 to 120 characters");
    assertThatThrownBy(() -> SystemSettings.normalize(SettingKey.HOSPITAL_NAME, "Bad\u0007Name"))
        .hasMessageContaining("control characters");
    assertThatThrownBy(() -> SystemSettings.normalize(SettingKey.CRITICAL_ESCALATION_EMAILS, "duty@mnh, x"))
        .hasMessage("Not a valid email address: duty@mnh");
    assertThat(SystemSettings.normalize(SettingKey.CRITICAL_ACK_MINUTES, " 045 ")).isEqualTo("45");
    assertThat(SystemSettings.normalize(SettingKey.CRITICAL_ESCALATION_EMAILS, "  ")).isEmpty();
  }

  @Test
  void oneInvalidValueMeansNothingIsSavedAndEveryErrorIsReported() {
    InvalidSettingsException e = org.junit.jupiter.api.Assertions.assertThrows(InvalidSettingsException.class,
        () -> admin.update(values(SettingKey.HOSPITAL_NAME, "Mloganzila Hospital",
            SettingKey.URGENT_ACK_MINUTES, "99999",
            "NO_SUCH_SETTING", "1"), adminId));

    assertThat(e.fields()).containsOnlyKeys("URGENT_ACK_MINUTES", "NO_SUCH_SETTING");
    assertThat(table).isEmpty();
    verify(repo, never()).save(any());
    verify(audit, never()).log(anyString(), anyString(), any(), anyString(), anyString(), any(), any());
  }

  // ── Reset ──────────────────────────────────────────────────────────────────

  @Test
  void resettingOrSavingTheDefaultRemovesTheCustomisation() {
    admin.update(values(SettingKey.MWL_PUBLISH_AHEAD_DAYS, "3", SettingKey.HOSPITAL_ADDRESS, "P.O. Box 1, Mloganzila"),
        adminId);
    assertThat(table).containsKeys("MWL_PUBLISH_AHEAD_DAYS", "HOSPITAL_ADDRESS");

    admin.update(values(SettingKey.MWL_PUBLISH_AHEAD_DAYS, null,
        SettingKey.HOSPITAL_ADDRESS, "P.O. Box 65000, Dar es Salaam, Tanzania"), adminId);

    assertThat(table).isEmpty();
    assertThat(settings.number(SettingKey.MWL_PUBLISH_AHEAD_DAYS)).isEqualTo(7);
    verify(audit).log(eq("SYSTEM_SETTING_RESET"), any(), any(), any(), eq("MWL_PUBLISH_AHEAD_DAYS"), any(), any());
  }

  @Test
  void savingAnUnchangedValueIsNotAudited() {
    admin.update(values(SettingKey.MWL_PUBLISH_AHEAD_DAYS, "7"), adminId); // equals the default
    assertThat(table).isEmpty();
    verify(audit, never()).log(anyString(), anyString(), any(), anyString(), anyString(), any(), any());
  }

  // ── Listing ────────────────────────────────────────────────────────────────

  @Test
  void listShowsEverySettingInPageOrderWithWhoChangedIt() {
    admin.update(values(SettingKey.INFERENCE_JOB_TIMEOUT_MINUTES, "120"), adminId);

    List<SettingDto> list = admin.list();

    assertThat(list).hasSize(SettingKey.values().length);
    assertThat(list.get(0).key()).isEqualTo("HOSPITAL_NAME");
    SettingDto ai = list.stream().filter(d -> d.key().equals("INFERENCE_JOB_TIMEOUT_MINUTES")).findFirst().orElseThrow();
    assertThat(ai.value()).isEqualTo("120");
    assertThat(ai.defaultValue()).isEqualTo("360");
    assertThat(ai.customised()).isTrue();
    assertThat(ai.updatedBy()).isEqualTo("admin");
    assertThat(ai.unit()).isEqualTo("minutes");
    assertThat(ai.categoryLabel()).isEqualTo("AI analysis");
    SettingDto name = list.get(0);
    assertThat(name.customised()).isFalse();
    assertThat(name.updatedBy()).isNull();
  }
}
