package mnh.mri.report.template;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import mnh.mri.audit.AuditService;
import mnh.mri.auth.repository.UserRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

class ReportTemplateServiceTest {

  private ReportTemplateRepository repo;
  private AuditService audit;
  private ReportTemplateService service;
  private final UUID me = UUID.randomUUID();

  @BeforeEach
  void setUp() {
    repo = mock(ReportTemplateRepository.class);
    audit = mock(AuditService.class);
    service = new ReportTemplateService(repo, mock(UserRepository.class), audit);
    when(repo.save(any(ReportTemplate.class))).thenAnswer(i -> i.getArgument(0));
  }

  private static TemplateSection sec(String key, SectionKind kind, String text) {
    return new TemplateSection(key, key.toUpperCase(), kind, text);
  }

  private static void assertRejected(Runnable call, HttpStatus status) {
    assertThatThrownBy(call::run).isInstanceOfSatisfying(ResponseStatusException.class,
        e -> assertThat(e.getStatusCode()).isEqualTo(status));
  }

  @Test
  void structuredTemplateDerivesItsFlatBodyAndNormalisesModality() {
    var req = new ReportTemplateSaveRequest(" Chest CT ", "ct", "ignored client body",
        List.of(sec("technique", SectionKind.TECHNIQUE, "Axial."), sec("impression", SectionKind.IMPRESSION, "1. OK.")));

    ReportTemplateDto dto = service.create(req, me);

    assertThat(dto.modality()).isEqualTo("CT");
    assertThat(dto.name()).isEqualTo("Chest CT");
    assertThat(dto.sections()).hasSize(2);
    assertThat(dto.body()).isEqualTo("TECHNIQUE:\nAxial.\n\nIMPRESSION:\n1. OK.");
    verify(audit).log(eq("REPORT_TEMPLATE_CREATED"), eq("SUCCESS"), eq(me), eq("report_template"), any(), any(), any());
  }

  @Test
  void legacyFlatTemplateStillWorks() {
    ReportTemplateDto dto = service.create(new ReportTemplateSaveRequest("Old", null, "free text", null), me);
    assertThat(dto.body()).isEqualTo("free text");
    assertThat(dto.sections()).isNull();
    assertThat(dto.modality()).isNull();
  }

  @Test
  void rejectsUnknownModalityAndMissingContent() {
    assertRejected(() -> service.create(new ReportTemplateSaveRequest("x", "ZZ", "b", null), me), HttpStatus.BAD_REQUEST);
    assertRejected(() -> service.create(new ReportTemplateSaveRequest("x", "CT", "  ", null), me), HttpStatus.BAD_REQUEST);
    assertRejected(() -> service.create(new ReportTemplateSaveRequest("x", "CT", null, List.of()), me), HttpStatus.BAD_REQUEST);
    verify(repo, never()).save(any());
  }

  @Test
  void rejectsDuplicateKeysAndMoreThanOneImpression() {
    assertRejected(() -> service.create(new ReportTemplateSaveRequest("x", "CT", null,
        List.of(sec("a", SectionKind.FINDINGS, "1"), sec("a", SectionKind.FINDINGS, "2"))), me), HttpStatus.BAD_REQUEST);
    assertRejected(() -> service.create(new ReportTemplateSaveRequest("x", "CT", null,
        List.of(sec("a", SectionKind.IMPRESSION, "1"), sec("b", SectionKind.IMPRESSION, "2"))), me), HttpStatus.BAD_REQUEST);
  }

  @Test
  void rejectsControlAndBidiOverrideCharacters() {
    assertRejected(() -> service.create(new ReportTemplateSaveRequest("x", "CT", "ok\u0000bad", null), me), HttpStatus.BAD_REQUEST);
    assertRejected(() -> service.create(new ReportTemplateSaveRequest("x", "CT", null,
        List.of(sec("a", SectionKind.FINDINGS, "evil \u202E text"))), me), HttpStatus.BAD_REQUEST);
    // tabs and line breaks are normal in report text
    assertThat(service.create(new ReportTemplateSaveRequest("x", "CT", "a\tb\r\nc", null), me).body()).isEqualTo("a\tb\r\nc");
  }

  @Test
  void rejectsOversizedTemplates() {
    List<TemplateSection> big = new ArrayList<>();
    for (int i = 0; i < 6; i++) big.add(sec("s" + i, SectionKind.FINDINGS, "x".repeat(TemplateSection.MAX_TEXT)));
    assertRejected(() -> service.create(new ReportTemplateSaveRequest("x", "CT", null, big), me), HttpStatus.BAD_REQUEST);
  }

  @Test
  void aFlatBodyCannotOverwriteAStructuredTemplate() {
    ReportTemplate existing = new ReportTemplate();
    existing.setSections(List.of(sec("a", SectionKind.FINDINGS, "t")));
    UUID id = UUID.randomUUID();
    when(repo.findById(id)).thenReturn(Optional.of(existing));

    assertRejected(() -> service.update(id, new ReportTemplateSaveRequest("x", "CT", "flat", null), me), HttpStatus.CONFLICT);
    assertThat(existing.getSections()).hasSize(1);
  }

  @Test
  void updateAndDeleteReportMissingTemplatesAsNotFound() {
    UUID id = UUID.randomUUID();
    when(repo.findById(id)).thenReturn(Optional.empty());
    assertRejected(() -> service.update(id, new ReportTemplateSaveRequest("x", "CT", "b", null), me), HttpStatus.NOT_FOUND);
    assertRejected(() -> service.delete(id, me), HttpStatus.NOT_FOUND);
  }

  @Test
  void builtInTemplatesCannotBeDeletedButCustomOnesCan() {
    UUID builtIn = UUID.randomUUID();
    UUID custom = UUID.randomUUID();
    ReportTemplate sys = new ReportTemplate();
    sys.setSystemDefault(true);
    ReportTemplate mine = new ReportTemplate();
    when(repo.findById(builtIn)).thenReturn(Optional.of(sys));
    when(repo.findById(custom)).thenReturn(Optional.of(mine));

    assertRejected(() -> service.delete(builtIn, me), HttpStatus.CONFLICT);
    verify(repo, never()).delete(sys);

    service.delete(custom, me);
    verify(repo).delete(mine);
    verify(audit).log(eq("REPORT_TEMPLATE_DELETED"), eq("SUCCESS"), eq(me), eq("report_template"), eq(custom.toString()), any(), any());
  }

  @Test
  void listByModalityMapsDicomRadiographyCodesToXr() {
    when(repo.findByModalityOrModalityIsNullOrderByNameAsc("XR")).thenReturn(List.of());
    service.listByModality("dx");
    verify(repo).findByModalityOrModalityIsNullOrderByNameAsc("XR");
    assertRejected(() -> service.listByModality("nope"), HttpStatus.BAD_REQUEST);
  }
}
