package mnh.mri.audit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.RETURNS_DEEP_STUBS;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import jakarta.persistence.criteria.CriteriaBuilder;
import jakarta.persistence.criteria.CriteriaQuery;
import jakarta.persistence.criteria.Predicate;
import jakarta.persistence.criteria.Root;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import mnh.mri.audit.dto.AuditLogDto;
import mnh.mri.auth.entity.AuditLog;
import mnh.mri.auth.repository.AuditLogRepository;
import mnh.mri.common.ClientInfo;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.http.converter.json.Jackson2ObjectMapperBuilder;
import org.springframework.mock.web.MockHttpServletRequest;

class AuditServiceTest {

  private final AuditLogRepository repo = mock(AuditLogRepository.class);
  private final AuditService service = new AuditService(repo);

  @Test
  void logStoresTheEntryWithAControlCharacterFreeBoundedUserAgent() {
    UUID user = UUID.randomUUID();
    String ua = "Evil\r\nX-Injected: 1\t" + "A".repeat(600);

    service.log("STUDY_VIEWED", "SUCCESS", user, "study", "s-1", "10.0.0.1", ua);

    ArgumentCaptor<AuditLog> saved = ArgumentCaptor.forClass(AuditLog.class);
    verify(repo).save(saved.capture());
    AuditLog a = saved.getValue();
    assertThat(a.getAction()).isEqualTo("STUDY_VIEWED");
    assertThat(a.getOutcome()).isEqualTo("SUCCESS");
    assertThat(a.getUserId()).isEqualTo(user);
    assertThat(a.getResourceType()).isEqualTo("study");
    assertThat(a.getResourceId()).isEqualTo("s-1");
    assertThat(a.getIpAddress()).isEqualTo("10.0.0.1");
    assertThat(a.getUserAgent()).doesNotContain("\r", "\n", "\t").startsWith("EvilX-Injected: 1").hasSize(500);
  }

  @Test
  void logAcceptsAMissingUserAgent() {
    service.log("LOGOUT", "SUCCESS", null, "auth", null, null, null);
    ArgumentCaptor<AuditLog> saved = ArgumentCaptor.forClass(AuditLog.class);
    verify(repo).save(saved.capture());
    assertThat(saved.getValue().getUserAgent()).isNull();
  }

  @SuppressWarnings("unchecked")
  private Specification<AuditLog> capturedSpec() {
    ArgumentCaptor<Specification<AuditLog>> spec = ArgumentCaptor.forClass(Specification.class);
    verify(repo, org.mockito.Mockito.atLeastOnce()).findAll(spec.capture(), any(Pageable.class));
    return spec.getValue();
  }

  @Test
  @SuppressWarnings("unchecked")
  void everyFilterBecomesAPredicate() {
    when(repo.findAll(any(Specification.class), any(Pageable.class))).thenReturn(new PageImpl<>(List.of()));
    UUID user = UUID.randomUUID();
    Instant from = Instant.parse("2026-11-01T00:00:00Z");
    Instant to = Instant.parse("2026-11-30T00:00:00Z");

    service.query(user, "login", "auth", from, to, PageRequest.of(0, 10));

    Root<AuditLog> root = mock(Root.class, RETURNS_DEEP_STUBS);
    CriteriaQuery<?> query = mock(CriteriaQuery.class);
    CriteriaBuilder cb = mock(CriteriaBuilder.class, RETURNS_DEEP_STUBS);
    capturedSpec().toPredicate(root, query, cb);

    verify(cb).equal(root.get("userId"), user);
    verify(cb).like(any(), eq("LOGIN%")); // prefix match, case-insensitive
    verify(cb).equal(root.get("resourceType"), "auth");
    verify(cb).greaterThanOrEqualTo(root.<Instant>get("createdAt"), from);
    verify(cb).lessThanOrEqualTo(root.<Instant>get("createdAt"), to);
    verify(cb).and(any(Predicate[].class));
  }

  @Test
  @SuppressWarnings("unchecked")
  void noFiltersMatchEverythingAndBlankTextFiltersAreIgnored() {
    when(repo.findAll(any(Specification.class), any(Pageable.class))).thenReturn(new PageImpl<>(List.of()));

    service.queryEntities(null, " ", "", null, null, PageRequest.of(0, 10));

    Root<AuditLog> root = mock(Root.class, RETURNS_DEEP_STUBS);
    CriteriaBuilder cb = mock(CriteriaBuilder.class, RETURNS_DEEP_STUBS);
    capturedSpec().toPredicate(root, mock(CriteriaQuery.class), cb);

    verify(cb).conjunction();
    verify(cb, never()).like(any(), anyString());
    verify(cb, never()).and(any(Predicate[].class));
  }

  @Test
  @SuppressWarnings("unchecked")
  void queryMapsEntriesToDtos() {
    AuditLog entry = AuditLog.builder().action("LOGIN_SUCCESS").outcome("SUCCESS").resourceType("auth").build();
    when(repo.findAll(any(Specification.class), any(Pageable.class))).thenReturn(new PageImpl<>(List.of(entry)));

    var page = service.query(null, null, null, null, null, PageRequest.of(0, 10));

    assertThat(page.getContent()).singleElement().satisfies(d -> assertThat(d.action()).isEqualTo("LOGIN_SUCCESS"));
  }

  @Test
  void detailsAreStoredAsJson() {
    service.log("STUDY_SEND_QUEUED", "SUCCESS", null, "STUDY", "s-1", null, null, Map.of("node", "CL\"V"));

    ArgumentCaptor<AuditLog> saved = ArgumentCaptor.forClass(AuditLog.class);
    verify(repo).save(saved.capture());
    assertThat(saved.getValue().getDetails()).isEqualTo("{\"node\":\"CL\\\"V\"}");
  }

  @Test
  void theApiCarriesDetailsAsAnObjectNotAsQuotedText() throws Exception {
    ObjectMapper json = Jackson2ObjectMapperBuilder.json().build();
    AuditLog sent = AuditLog.builder().action("STUDY_SEND_QUEUED").details("{\"node\": \"CLV\"}").build();
    AuditLog plain = AuditLog.builder().action("LOGOUT").build();

    assertThat(json.readTree(json.writeValueAsString(AuditLogDto.from(sent))).at("/details/node").asText())
        .isEqualTo("CLV");
    assertThat(json.readTree(json.writeValueAsString(AuditLogDto.from(plain))).get("details").isNull()).isTrue();
  }

  // ── ClientInfo: the address that ends up in the audit log ────────────────

  @Test
  void clientIpPrefersTheAddressNginxSawAndNeverTheForgeableFirstHop() {
    MockHttpServletRequest r = new MockHttpServletRequest();
    r.setRemoteAddr("172.18.0.9");
    assertThat(ClientInfo.ip(r)).isEqualTo("172.18.0.9");

    r.addHeader("X-Forwarded-For", "6.6.6.6, 10.1.2.3");
    assertThat(ClientInfo.ip(r)).isEqualTo("10.1.2.3");

    r.addHeader("X-Real-IP", " 10.9.9.9 ");
    assertThat(ClientInfo.ip(r)).isEqualTo("10.9.9.9");

    r.addHeader("User-Agent", "Browser/1.0");
    assertThat(ClientInfo.userAgent(r)).isEqualTo("Browser/1.0");
  }
}
