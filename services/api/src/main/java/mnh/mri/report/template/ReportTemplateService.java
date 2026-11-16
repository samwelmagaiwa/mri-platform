package mnh.mri.report.template;

import java.util.List;
import java.util.UUID;
import mnh.mri.auth.repository.UserRepository;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class ReportTemplateService {

  private final ReportTemplateRepository templateRepo;
  private final UserRepository userRepo;

  public ReportTemplateService(ReportTemplateRepository templateRepo, UserRepository userRepo) {
    this.templateRepo = templateRepo;
    this.userRepo = userRepo;
  }

  @Transactional(readOnly = true)
  public List<ReportTemplateDto> listAll() {
    return templateRepo.findAllByOrderByNameAsc().stream().map(ReportTemplateDto::from).toList();
  }

  @Transactional(readOnly = true)
  public List<ReportTemplateDto> listByModality(String modality) {
    return templateRepo.findByModalityOrModalityIsNullOrderByNameAsc(modality)
        .stream().map(ReportTemplateDto::from).toList();
  }

  @Transactional
  public ReportTemplateDto create(ReportTemplateSaveRequest req, UUID authorId) {
    ReportTemplate t = new ReportTemplate();
    t.setName(req.name());
    t.setModality(req.modality());
    t.setBody(req.body());
    userRepo.findById(authorId).ifPresent(t::setCreatedBy);
    return ReportTemplateDto.from(templateRepo.save(t));
  }

  @Transactional
  public ReportTemplateDto update(UUID id, ReportTemplateSaveRequest req) {
    ReportTemplate t = templateRepo.findById(id)
        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Template not found"));
    t.setName(req.name());
    t.setModality(req.modality());
    t.setBody(req.body());
    return ReportTemplateDto.from(templateRepo.save(t));
  }

  @Transactional
  public void delete(UUID id) {
    if (!templateRepo.existsById(id)) {
      throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Template not found");
    }
    templateRepo.deleteById(id);
  }
}
