package mnh.mri.report.template;

import java.util.List;
import java.util.UUID;
import mnh.mri.audit.AuditService;
import mnh.mri.auth.repository.UserRepository;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class ReportPhraseService {

  private final ReportPhraseRepository repo;
  private final UserRepository userRepo;
  private final AuditService auditService;

  public ReportPhraseService(ReportPhraseRepository repo, UserRepository userRepo, AuditService auditService) {
    this.repo = repo;
    this.userRepo = userRepo;
    this.auditService = auditService;
  }

  @Transactional(readOnly = true)
  public List<ReportPhraseDto> list(String modality) {
    String wanted = TemplateModality.forExam(modality);
    if (!TemplateModality.isAllowed(wanted)) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unsupported modality");
    }
    List<ReportPhrase> found = wanted == null
        ? repo.findAllByOrderByShortcutAsc()
        : repo.findByModalityOrModalityIsNullOrderByShortcutAsc(wanted);
    return found.stream().map(ReportPhraseDto::from).toList();
  }

  @Transactional
  public ReportPhraseDto create(ReportPhraseSaveRequest req, UUID userId) {
    ReportPhrase p = new ReportPhrase();
    apply(p, req, true);
    userRepo.findById(userId).ifPresent(p::setCreatedBy);
    ReportPhrase saved = save(p);
    auditService.log("REPORT_PHRASE_CREATED", "SUCCESS", userId, "report_phrase", saved.getId().toString(), null, null);
    return ReportPhraseDto.from(saved);
  }

  @Transactional
  public ReportPhraseDto update(UUID id, ReportPhraseSaveRequest req, UUID userId) {
    ReportPhrase p = repo.findById(id)
        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Phrase not found"));
    String oldShortcut = p.getShortcut();
    String oldModality = p.getModality();
    apply(p, req, !oldShortcut.equals(req.shortcut()) || !java.util.Objects.equals(oldModality, TemplateModality.normalise(req.modality())));
    ReportPhrase saved = save(p);
    auditService.log("REPORT_PHRASE_UPDATED", "SUCCESS", userId, "report_phrase", id.toString(), null, null);
    return ReportPhraseDto.from(saved);
  }

  @Transactional
  public void delete(UUID id, UUID userId) {
    if (!repo.existsById(id)) {
      throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Phrase not found");
    }
    repo.deleteById(id);
    auditService.log("REPORT_PHRASE_DELETED", "SUCCESS", userId, "report_phrase", id.toString(), null, null);
  }

  private void apply(ReportPhrase p, ReportPhraseSaveRequest req, boolean checkUnique) {
    String modality = TemplateModality.normalise(req.modality());
    if (!TemplateModality.isAllowed(modality)) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unsupported modality");
    }
    TemplateText.requireClean(req.text(), "text");
    TemplateText.requireClean(req.region(), "region");
    if (req.text().isBlank()) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "text must not be blank");
    }
    if (checkUnique && (modality == null
        ? repo.existsByShortcutAndModalityIsNull(req.shortcut())
        : repo.existsByShortcutAndModality(req.shortcut(), modality))) {
      throw conflict();
    }
    p.setShortcut(req.shortcut());
    p.setText(req.text());
    p.setModality(modality);
    p.setRegion(req.region() == null || req.region().isBlank() ? null : req.region().trim());
  }

  /** The unique index decides races the pre-check cannot. */
  private ReportPhrase save(ReportPhrase p) {
    try {
      return repo.saveAndFlush(p);
    } catch (DataIntegrityViolationException e) {
      throw conflict();
    }
  }

  private static ResponseStatusException conflict() {
    return new ResponseStatusException(HttpStatus.CONFLICT, "That shortcut already exists for this modality");
  }
}
