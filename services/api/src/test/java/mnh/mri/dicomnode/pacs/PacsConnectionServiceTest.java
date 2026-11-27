package mnh.mri.dicomnode.pacs;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import mnh.mri.audit.AuditService;
import mnh.mri.auth.entity.User;
import mnh.mri.auth.repository.UserRepository;
import mnh.mri.dicomnode.pacs.PacsConnectionDtos.PacsConnectionDto;
import mnh.mri.dicomnode.pacs.PacsConnectionDtos.UpdatePacsConnectionRequest;
import mnh.mri.webhook.OrthancClient;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

class PacsConnectionServiceTest {

  private PacsConnectionSettingsRepository repo;
  private OrthancClient orthanc;
  private UserRepository users;
  private AuditService audit;
  private Map<String, List<String>> dns;
  private PacsConnectionSettings stored;
  private final UUID admin = UUID.randomUUID();

  @BeforeEach
  void setUp() {
    repo = mock(PacsConnectionSettingsRepository.class);
    orthanc = mock(OrthancClient.class);
    users = mock(UserRepository.class);
    audit = mock(AuditService.class);
    dns = Map.of("pacs.mloganzila.or.tz", List.of("192.168.236.19"));
    when(orthanc.ownAet()).thenReturn("ORTHANC");
    when(repo.findById(PacsConnectionSettings.SINGLETON_ID)).thenAnswer(inv -> Optional.ofNullable(stored));
    when(repo.save(any())).thenAnswer(inv -> stored = inv.getArgument(0));
    User u = new User();
    u.setId(admin);
    u.setUsername("admin");
    when(users.findById(admin)).thenReturn(Optional.of(u));
  }

  private PacsConnectionService service(String bind, String appBaseUrl) {
    return new PacsConnectionService(repo, orthanc, h -> dns.getOrDefault(h, List.of()), users, audit,
        4242, bind, appBaseUrl);
  }

  private void store(String ip, String host) {
    stored = new PacsConnectionSettings();
    stored.setHostIp(ip);
    stored.setHostName(host);
    stored.setUpdatedBy(admin);
  }

  @Test
  void showsEverythingAScannerNeedsWithNoWarningsWhenAllIsRight() {
    store("192.168.236.19", "pacs.mloganzila.or.tz");

    PacsConnectionDto d = service("0.0.0.0", "http://pacs.mloganzila.or.tz").get();

    assertThat(d.aeTitle()).isEqualTo("ORTHANC");
    assertThat(d.hostIp()).isEqualTo("192.168.236.19");
    assertThat(d.hostName()).isEqualTo("pacs.mloganzila.or.tz");
    assertThat(d.port()).isEqualTo(4242);
    assertThat(d.services()).hasSize(4).anyMatch(s -> s.startsWith("Modality Worklist"));
    assertThat(d.listeningOnNetwork()).isTrue();
    assertThat(d.bindAddress()).isEqualTo("0.0.0.0");
    assertThat(d.hostNameResolvesTo()).containsExactly("192.168.236.19");
    assertThat(d.warnings()).isEmpty();
    assertThat(d.updatedBy()).isEqualTo("admin");
  }

  @Test
  void reportsWhetherScannersCanReachThePacsFromTheBindAddress() {
    store("192.168.236.19", null);

    PacsConnectionDto local = service("127.0.0.1", "").get();
    assertThat(local.listeningOnNetwork()).isFalse();
    assertThat(local.bindAddress()).isEqualTo("127.0.0.1");
    assertThat(local.warnings()).isEmpty(); // shown as the dialog's network status, not a warning

    assertThat(service("localhost", "").get().listeningOnNetwork()).isFalse();
    assertThat(service(" ", "").get().bindAddress()).isEqualTo("127.0.0.1"); // unset = safe default

    PacsConnectionDto network = service("0.0.0.0", "").get();
    assertThat(network.listeningOnNetwork()).isTrue();
    assertThat(network.bindAddress()).isEqualTo("0.0.0.0");
    assertThat(service("192.168.236.19", "").get().listeningOnNetwork()).isTrue(); // bound to the LAN card
  }

  @Test
  void warnsWhenTheIpIsMissingThePacsIsDownOrDnsDisagrees() {
    when(orthanc.ownAet()).thenThrow(new RuntimeException("connection refused"));
    store(null, "old-pacs.mnh.local");
    PacsConnectionDto d = service("0.0.0.0", "").get();
    assertThat(d.aeTitle()).isNull();
    assertThat(d.warnings()).hasSize(3)
        .anyMatch(w -> w.contains("IP address is not set"))
        .anyMatch(w -> w.contains("not responding"))
        .anyMatch(w -> w.contains("does not resolve"));

    // PACS back up; the DNS name now points at another machine.
    org.mockito.Mockito.reset(orthanc);
    when(orthanc.ownAet()).thenReturn("ORTHANC");
    dns = Map.of("pacs.mloganzila.or.tz", List.of("192.168.236.50"));
    store("192.168.236.19", "pacs.mloganzila.or.tz");
    assertThat(service("0.0.0.0", "").get().warnings())
        .singleElement().asString().contains("points to 192.168.236.50, not 192.168.236.19");
  }

  @Test
  void beforeAnythingIsSavedTheHostComesFromTheAppAddress() {
    assertThat(service("0.0.0.0", "http://pacs.mloganzila.or.tz").get().hostName()).isEqualTo("pacs.mloganzila.or.tz");
    assertThat(service("0.0.0.0", "http://192.168.236.19").get().hostIp()).isEqualTo("192.168.236.19");
    PacsConnectionDto local = service("0.0.0.0", "http://localhost").get();
    assertThat(local.hostIp()).isNull();
    assertThat(local.hostName()).isNull();
    assertThat(local.updatedAt()).isNull();
  }

  @Test
  void adminUpdatesTheAddressWhenTheServerMovesAndItIsAudited() {
    store("192.168.236.19", "pacs.mloganzila.or.tz");
    dns = Map.of("pacs.mloganzila.or.tz", List.of("192.168.236.20"));

    PacsConnectionDto d = service("0.0.0.0", "").update(
        new UpdatePacsConnectionRequest(" 192.168.236.20 ", "PACS.Mloganzila.or.tz", "  VLAN 236  "), admin);

    assertThat(d.hostIp()).isEqualTo("192.168.236.20");
    assertThat(d.hostName()).isEqualTo("pacs.mloganzila.or.tz");
    assertThat(d.note()).isEqualTo("VLAN 236");
    assertThat(d.warnings()).isEmpty();
    assertThat(stored.getUpdatedBy()).isEqualTo(admin);
    verify(audit).log(eq("PACS_CONNECTION_UPDATED"), eq("SUCCESS"), eq(admin), eq("pacs_connection"),
        eq("192.168.236.20 pacs.mloganzila.or.tz"), any(), any());
  }

  @Test
  void clearingTheHostNameIsAllowed() {
    store("192.168.236.19", "pacs.mloganzila.or.tz");
    PacsConnectionDto d = service("0.0.0.0", "").update(new UpdatePacsConnectionRequest("192.168.236.19", " ", null), admin);
    assertThat(d.hostName()).isNull();
  }

  @Test
  void addressesAScannerCannotUseAreRefused() {
    PacsConnectionService s = service("0.0.0.0", "");
    for (String bad : List.of("192.168.236.300", "192.168.236", "10.0.0.1/24", "abc")) {
      assertBadRequest(() -> s.update(new UpdatePacsConnectionRequest(bad, null, null), admin), "valid IPv4");
    }
    for (String unreachable : List.of("127.0.0.1", "0.0.0.0", "255.255.255.255")) {
      assertBadRequest(() -> s.update(new UpdatePacsConnectionRequest(unreachable, null, null), admin), "cannot be reached");
    }
    assertBadRequest(() -> s.update(new UpdatePacsConnectionRequest(null, "bad host!", null), admin), "valid host name");
    assertBadRequest(() -> s.update(new UpdatePacsConnectionRequest(null, "-pacs.mnh", null), admin), "valid host name");
    assertBadRequest(() -> s.update(new UpdatePacsConnectionRequest(null, "localhost", null), admin), "localhost");
    verify(repo, never()).save(any());
    verify(audit, never()).log(anyString(), anyString(), any(), anyString(), anyString(), any(), any());
  }

  private static void assertBadRequest(Runnable call, String text) {
    assertThatThrownBy(call::run).isInstanceOf(ResponseStatusException.class).hasMessageContaining(text)
        .satisfies(e -> assertThat(((ResponseStatusException) e).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST));
  }

  @Test
  void aRenamedAeTitleIsShownLiveAndAnUnsafeOneIsFlagged() {
    store("192.168.236.19", null);
    when(orthanc.ownAet()).thenReturn("MNH_PACS");
    PacsConnectionDto renamed = service("0.0.0.0", "").get();
    assertThat(renamed.aeTitle()).isEqualTo("MNH_PACS");
    assertThat(renamed.warnings()).isEmpty();

    when(orthanc.ownAet()).thenReturn("Mnh Pacs");
    assertThat(service("0.0.0.0", "").get().warnings()).singleElement().asString().contains("Prefer capitals");

    when(orthanc.ownAet()).thenReturn("MNH_PACS_TOO_LONG_NAME");
    assertThat(service("0.0.0.0", "").get().warnings()).singleElement().asString().contains("not valid DICOM");
  }
}
