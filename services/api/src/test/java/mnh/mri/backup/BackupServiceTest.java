package mnh.mri.backup;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.HashMap;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import mnh.mri.audit.AuditService;
import mnh.mri.auth.repository.UserRepository;
import mnh.mri.backup.BackupDtos.Scope;
import mnh.mri.settings.SystemSetting;
import mnh.mri.settings.SystemSettingRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.json.JsonMapper;

class BackupServiceTest {

  private static final Instant NOW = Instant.parse("2026-12-29T10:00:00Z");
  private static final UUID ADMIN = UUID.randomUUID();

  private final Map<String, SystemSetting> table = new HashMap<>();
  private final SystemSettingRepository rows = mock(SystemSettingRepository.class);
  private final AuditService audit = mock(AuditService.class);
  private final BackupService service =
      new BackupService(rows, mock(UserRepository.class), audit, Clock.fixed(NOW, ZoneOffset.UTC));

  @BeforeEach
  void rowsInMemory() {
    when(rows.findById(anyString())).thenAnswer(i -> Optional.ofNullable(table.get(i.<String>getArgument(0))));
    when(rows.save(any())).thenAnswer(i -> {
      SystemSetting row = i.getArgument(0);
      table.put(row.getKey(), row);
      return row;
    });
  }

  private void stored(String key, String json) {
    SystemSetting row = new SystemSetting();
    row.setKey(key);
    row.setValue(json);
    table.put(key, row);
  }

  private void agentReported(String extra) {
    stored(BackupService.STATUS_KEY, "{\"agentSeenAt\":\"2026-12-29T12:58:00+03:00\"" + extra + "}");
  }

  @Test
  void theDefaultIsMonthlyAndNothingIsSavedByLooking() {
    var view = service.view();

    assertThat(view.config()).isEqualTo(BackupConfig.defaults());
    assertThat(view.config().records().frequency()).isEqualTo(BackupConfig.Frequency.MONTHLY);
    assertThat(view.config().images().frequency()).isEqualTo(BackupConfig.Frequency.MONTHLY);
    assertThat(view.customised()).isFalse();
    assertThat(view.agentOnline()).isFalse();
    assertThat(view.status().runs()).isEmpty();
    assertThat(table).isEmpty();
  }

  @Test
  void theDefaultsMatchTheOnesTheAgentUses() throws IOException {
    try (InputStream shared = getClass().getResourceAsStream("/backup-defaults.json")) {
      var expected = JsonMapper.builder().build().readValue(shared, BackupConfig.class);
      assertThat(BackupConfig.defaults()).isEqualTo(expected);
    }
  }

  @Test
  void aSavedScheduleIsReturnedAndAudited() {
    var config = new BackupConfig(
        new BackupConfig.Plan(true, BackupConfig.Frequency.DAILY, "23:30", 1, 1),
        new BackupConfig.Plan(false, BackupConfig.Frequency.WEEKLY, "04:00", 6, 1),
        90, 10);

    var view = service.save(config, ADMIN, "10.0.0.5", "test");

    assertThat(view.config()).isEqualTo(config);
    assertThat(view.customised()).isTrue();
    verify(audit).log(eq("BACKUP_SETTINGS_CHANGED"), eq("SUCCESS"), eq(ADMIN), eq("backup"),
        eq(BackupService.CONFIG_KEY), eq("10.0.0.5"), eq("test"),
        eq(Map.of("records", "daily at 23:30", "images", "off", "keep", "90 days, at least 10")));
  }

  @Test
  void anUnreadableSavedScheduleFallsBackToTheDefault() {
    stored(BackupService.CONFIG_KEY, "not json");

    var view = service.view();

    assertThat(view.config()).isEqualTo(BackupConfig.defaults());
    assertThat(view.customised()).isFalse();
  }

  @Test
  void theAgentsReportIsPassedOnAndUnknownFieldsAreIgnored() {
    agentReported(",\"encrypted\":true,\"plans\":{\"records\":{\"nextRunAt\":\"2027-01-01T02:00:00+03:00\","
        + "\"attempts\":2}},\"runs\":[{\"id\":\"a\",\"what\":\"records\",\"status\":\"SUCCEEDED\"}]");

    var view = service.view();

    assertThat(view.agentOnline()).isTrue();
    assertThat(view.status().encrypted()).isTrue();
    assertThat(view.status().plans().get("records").nextRunAt()).isNotNull();
    assertThat(view.status().runs()).hasSize(1);
  }

  @Test
  void aReportWithOnlyAHeartbeatIsReadNotThrownAway() {
    agentReported("");

    var status = service.view().status();

    assertThat(status.agentSeenAt()).isNotNull();
    assertThat(status.encrypted()).isFalse();
  }

  @Test
  void aReportFromTheRealAgentIsReadInFull() throws IOException {
    // Captured from scripts/backup_agent.py, whose tests check that it still writes these fields.
    try (InputStream sample = getClass().getResourceAsStream("/backup-status.sample.json")) {
      stored(BackupService.STATUS_KEY, new String(sample.readAllBytes(), StandardCharsets.UTF_8));
    }

    var status = service.view().status();

    assertThat(status.agentSeenAt()).isNotNull();
    assertThat(status.lastRequestId()).isNotNull();
    assertThat(status.plans()).containsOnlyKeys("records", "images");
    assertThat(status.plans().get("images").nextRunAt()).isNotNull();
    assertThat(status.runs()).hasSize(2).allSatisfy(run -> assertThat(run).hasNoNullFieldsOrProperties());
    assertThat(status.freeBytes()).isNotNull();
    assertThat(status.offsiteFetchedAt()).isNotNull();
  }

  @Test
  void anAgentSilentForLongerThanFifteenMinutesIsOffline() {
    stored(BackupService.STATUS_KEY, "{\"agentSeenAt\":\"2026-12-29T09:40:00Z\"}");

    assertThat(service.view().agentOnline()).isFalse();
  }

  @Test
  void anAgentBusyWithALongRunIsStillOnline() {
    stored(BackupService.STATUS_KEY, "{\"agentSeenAt\":\"2026-12-29T08:00:00Z\","
        + "\"running\":{\"what\":\"images\",\"startedAt\":\"2026-12-29T08:00:00Z\"}}");

    assertThat(service.view().agentOnline()).isTrue();
  }

  @Test
  void backUpNowIsRefusedWhenTheAgentIsNotRunning() {
    assertThatThrownBy(() -> service.requestRun(Scope.ALL, ADMIN, null, null))
        .isInstanceOf(ResponseStatusException.class)
        .hasMessageContaining("not installed or not running");
    assertThat(table).isEmpty();
    verifyNoInteractions(audit);
  }

  @Test
  void backUpNowQueuesOneRequestUntilTheAgentTakesIt() {
    agentReported("");

    var view = service.requestRun(Scope.IMAGES, ADMIN, null, null);

    assertThat(view.pending().what()).isEqualTo("images");
    // The form the agent reads: lower-case scope, ISO time.
    assertThat(table.get(BackupService.REQUEST_KEY).getValue())
        .contains("\"what\":\"images\"", "\"requestedAt\":\"2026-12-29T10:00", "\"id\":\"");
    assertThatThrownBy(() -> service.requestRun(Scope.RECORDS, ADMIN, null, null))
        .hasMessageContaining("already running or waiting");

    agentReported(",\"lastRequestId\":\"" + view.pending().id() + "\"");
    assertThat(service.view().pending()).isNull();
    assertThat(service.requestRun(Scope.RECORDS, ADMIN, null, null).pending().what()).isEqualTo("records");
  }

  @Test
  void backUpNowIsRefusedWhileARunIsGoingOn() {
    agentReported(",\"running\":{\"what\":\"records\",\"startedAt\":\"2026-12-29T09:59:00Z\"}");

    assertThatThrownBy(() -> service.requestRun(Scope.ALL, ADMIN, null, null))
        .hasMessageContaining("already running or waiting");
  }

  @Test
  void aRequestNeverTakenStopsBlockingAfterTwelveHours() {
    agentReported("");
    stored(BackupService.REQUEST_KEY,
        "{\"id\":\"old\",\"what\":\"all\",\"requestedAt\":\"2026-12-28T20:00:00Z\"}");

    assertThat(service.view().pending()).isNull();
  }
}
