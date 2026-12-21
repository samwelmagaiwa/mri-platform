package mnh.mri.report.template;

import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import mnh.mri.audit.AuditService;
import mnh.mri.auth.repository.UserRepository;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class ReportTemplateService {

  static final int MAX_BODY = 20_000;
  static final int MAX_SECTIONS = 30;

  private final ReportTemplateRepository templateRepo;
  private final UserRepository userRepo;
  private final AuditService auditService;

  public ReportTemplateService(
      ReportTemplateRepository templateRepo, UserRepository userRepo, AuditService auditService) {
    this.templateRepo = templateRepo;
    this.userRepo = userRepo;
    this.auditService = auditService;
  }

  @Transactional(readOnly = true)
  public List<ReportTemplateDto> listAll() {
    return templateRepo.findAllByOrderByNameAsc().stream().map(ReportTemplateDto::from).toList();
  }

  /** Templates for one modality plus the modality-neutral ones. CR/DX/DR exams get the XR templates. */
  @Transactional(readOnly = true)
  public List<ReportTemplateDto> listByModality(String modality) {
    String wanted = TemplateModality.forExam(modality);
    if (!TemplateModality.isAllowed(wanted)) throw bad("Unsupported modality");
    return templateRepo.findByModalityOrModalityIsNullOrderByNameAsc(wanted)
        .stream().map(ReportTemplateDto::from).toList();
  }

  @Transactional
  public ReportTemplateDto create(ReportTemplateSaveRequest req, UUID authorId) {
    ReportTemplate t = new ReportTemplate();
    apply(t, req);
    userRepo.findById(authorId).ifPresent(t::setCreatedBy);
    ReportTemplate saved = templateRepo.save(t);
    auditService.log("REPORT_TEMPLATE_CREATED", "SUCCESS", authorId, "report_template",
        String.valueOf(saved.getId()), null, null);
    return ReportTemplateDto.from(saved);
  }

  @Transactional
  public ReportTemplateDto update(UUID id, ReportTemplateSaveRequest req, UUID userId) {
    ReportTemplate t = templateRepo.findById(id)
        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Template not found"));
    apply(t, req);
    ReportTemplate saved = templateRepo.save(t);
    auditService.log("REPORT_TEMPLATE_UPDATED", "SUCCESS", userId, "report_template",
        id.toString(), null, null);
    return ReportTemplateDto.from(saved);
  }

  @Transactional
  public void delete(UUID id, UUID userId) {
    ReportTemplate t = templateRepo.findById(id)
        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Template not found"));
    if (t.isSystemDefault()) {
      throw new ResponseStatusException(HttpStatus.CONFLICT,
          "A built-in template cannot be deleted; edit it instead");
    }
    templateRepo.delete(t);
    auditService.log("REPORT_TEMPLATE_DELETED", "SUCCESS", userId, "report_template",
        id.toString(), null, null);
  }

  /** Validates the request beyond bean validation and copies it onto the entity. */
  private void apply(ReportTemplate t, ReportTemplateSaveRequest req) {
    String modality = TemplateModality.normalise(req.modality());
    if (!TemplateModality.isAllowed(modality)) {
      throw bad("Unsupported modality; use one of " + new java.util.TreeSet<>(TemplateModality.ALLOWED));
    }
    TemplateText.requireClean(req.name(), "name");

    List<TemplateSection> sections = req.sections();
    if (sections != null && !sections.isEmpty()) {
      validateSections(sections);
      t.setSections(List.copyOf(sections));
      t.setBody(TemplateRenderer.render(sections));
    } else {
      if (t.getSections() != null) {
        throw new ResponseStatusException(HttpStatus.CONFLICT,
            "This is a structured template; send its sections instead of a flat body");
      }
      if (req.body() == null || req.body().isBlank()) {
        throw bad("Provide sections or a body");
      }
      TemplateText.requireClean(req.body(), "body");
      t.setSections(null);
      t.setBody(req.body());
    }
    t.setName(req.name().trim());
    t.setModality(modality);
  }

  private static void validateSections(List<TemplateSection> sections) {
    Set<String> keys = new HashSet<>();
    int impressions = 0;
    int total = 0;
    for (TemplateSection s : sections) {
      if (!keys.add(s.key())) throw bad("Duplicate section key: " + s.key());
      if (s.kind() == SectionKind.IMPRESSION) impressions++;
      TemplateText.requireClean(s.title(), "section title");
      TemplateText.requireClean(s.text(), "section text");
      total += s.title().length() + s.text().length();
    }
    if (impressions > 1) throw bad("A template can have at most one IMPRESSION section");
    if (total > MAX_BODY) throw bad("The template is too long (limit " + MAX_BODY + " characters)");
  }

  private static ResponseStatusException bad(String message) {
    return new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
  }
}
