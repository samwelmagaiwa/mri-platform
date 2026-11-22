package mnh.mri.research;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.Objects;
import java.util.UUID;
import java.util.stream.Collectors;
import mnh.mri.audit.AuditService;
import mnh.mri.auth.entity.User;
import mnh.mri.auth.repository.UserRepository;
import mnh.mri.download.DownloadTicketService;
import mnh.mri.research.dto.ResearchExportDto;
import mnh.mri.research.dto.ReviewResearchExportRequest;
import mnh.mri.research.dto.SubmitResearchExportRequest;
import mnh.mri.study.entity.Study;
import mnh.mri.study.repository.StudyRepository;
import org.springframework.data.domain.Sort;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.server.ResponseStatusException;

/** Research export requests: submission, administrator review, export job, download. */
@Service
public class ResearchExportService {

  private static final Sort NEWEST_FIRST = Sort.by(Sort.Direction.DESC, "createdAt");

  private final ResearchExportRepository repo;
  private final StudyRepository studyRepo;
  private final UserRepository userRepo;
  private final ResearchExportWorker worker;
  private final DownloadTicketService tickets;
  private final AuditService auditService;

  public ResearchExportService(
      ResearchExportRepository repo,
      StudyRepository studyRepo,
      UserRepository userRepo,
      ResearchExportWorker worker,
      DownloadTicketService tickets,
      AuditService auditService) {
    this.repo = repo;
    this.studyRepo = studyRepo;
    this.userRepo = userRepo;
    this.worker = worker;
    this.tickets = tickets;
    this.auditService = auditService;
  }

  @Transactional
  public ResearchExportDto submit(UUID requesterId, SubmitResearchExportRequest req, String ip, String ua) {
    ResearchExportRequest r = new ResearchExportRequest();
    r.setRequesterId(requesterId);
    r.setTitle(req.title().trim());
    r.setPurpose(req.purpose().trim());
    r.setCriteria(req.criteria() == null || req.criteria().isBlank() ? null : req.criteria().trim());
    r.setStudyIds(resolveStudies(req.studies()).toArray(UUID[]::new));
    repo.save(r);
    auditService.log("RESEARCH_EXPORT_REQUESTED", "SUCCESS", requesterId,
        "research_export", r.getId().toString(), ip, ua);
    return toDtos(List.of(r)).get(0);
  }

  /**
   * Turns accession numbers, Study Instance UIDs or platform ids into study ids,
   * keeping order and dropping duplicates. Fails listing every reference not found.
   */
  List<UUID> resolveStudies(List<String> refs) {
    Set<UUID> ids = new LinkedHashSet<>();
    List<String> unknown = new ArrayList<>();
    for (String raw : refs) {
      String ref = raw.trim();
      Optional<Study> study = parseUuid(ref).flatMap(studyRepo::findById)
          .or(() -> studyRepo.findByAccessionNumber(ref))
          .or(() -> studyRepo.findFirstByStudyInstanceUid(ref))
          .filter(s -> s.getDeletedAt() == null);
      study.ifPresentOrElse(s -> ids.add(s.getId()), () -> unknown.add(ref));
    }
    if (!unknown.isEmpty()) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
          "Studies not found: " + String.join(", ", unknown.subList(0, Math.min(unknown.size(), 20)))
              + (unknown.size() > 20 ? " (and " + (unknown.size() - 20) + " more)" : ""));
    }
    return new ArrayList<>(ids);
  }

  @Transactional(readOnly = true)
  public List<ResearchExportDto> mine(UUID userId) {
    return toDtos(repo.findByRequesterId(userId, NEWEST_FIRST));
  }

  /** Admin view: one status, or everything when {@code status} is null. */
  @Transactional(readOnly = true)
  public List<ResearchExportDto> list(Collection<ResearchExportRequest.Status> statuses) {
    return toDtos(statuses == null || statuses.isEmpty()
        ? repo.findAll(NEWEST_FIRST)
        : repo.findByStatusIn(statuses, NEWEST_FIRST));
  }

  @Transactional
  public ResearchExportDto review(UUID id, ReviewResearchExportRequest decision, UUID adminId, String ip, String ua) {
    ResearchExportRequest r = find(id);
    if (r.getStatus() != ResearchExportRequest.Status.PENDING) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, "Request already reviewed");
    }
    r.setReviewedBy(adminId);
    r.setReviewedAt(Instant.now());
    r.setReviewComment(decision.comment() == null || decision.comment().isBlank() ? null : decision.comment().trim());
    r.setStatus(decision.approve() ? ResearchExportRequest.Status.EXPORTING : ResearchExportRequest.Status.REJECTED);
    repo.save(r);
    auditService.log(decision.approve() ? "RESEARCH_EXPORT_APPROVED" : "RESEARCH_EXPORT_REJECTED",
        "SUCCESS", adminId, "research_export", id.toString(), ip, ua);
    if (decision.approve()) {
      startAfterCommit(id);
    }
    return toDtos(List.of(r)).get(0);
  }

  @Transactional
  public ResearchExportDto retry(UUID id, UUID adminId, String ip, String ua) {
    ResearchExportRequest r = find(id);
    if (r.getStatus() != ResearchExportRequest.Status.FAILED) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, "Only failed exports can be retried");
    }
    r.setStatus(ResearchExportRequest.Status.EXPORTING);
    r.setErrorMessage(null);
    repo.save(r);
    auditService.log("RESEARCH_EXPORT_RETRIED", "SUCCESS", adminId, "research_export", id.toString(), ip, ua);
    startAfterCommit(id);
    return toDtos(List.of(r)).get(0);
  }

  /** One-time link to the ZIP, for the requester or an administrator. */
  @Transactional(readOnly = true)
  public String downloadTicket(UUID id, UUID userId, boolean isAdmin) {
    ResearchExportRequest r = find(id);
    if (!isAdmin && !userId.equals(r.getRequesterId())) {
      throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Request not found");
    }
    if (r.getStatus() != ResearchExportRequest.Status.EXPORTED || r.getExportPath() == null) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, "The dataset is not ready");
    }
    Path file = Path.of(r.getExportPath());
    if (!Files.isRegularFile(file)) {
      throw new ResponseStatusException(HttpStatus.GONE, "The dataset file is no longer on the server");
    }
    String filename = "research-" + r.getId().toString().substring(0, 8) + ".zip";
    return tickets.issue(new DownloadTicketService.DownloadTicket(
        userId, filename, "application/zip", "RESEARCH_EXPORT_DOWNLOADED", "research_export",
        id.toString(), out -> Files.copy(file, out)));
  }

  private void startAfterCommit(UUID id) {
    // The worker reads the row in its own thread: start it only once EXPORTING is committed.
    TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
      @Override
      public void afterCommit() {
        worker.run(id);
      }
    });
  }

  private ResearchExportRequest find(UUID id) {
    return repo.findById(id)
        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Request not found"));
  }

  private List<ResearchExportDto> toDtos(List<ResearchExportRequest> rows) {
    Set<UUID> userIds = rows.stream().map(ResearchExportRequest::getRequesterId)
        .filter(Objects::nonNull).collect(Collectors.toSet());
    Map<UUID, String> names = userRepo.findAllById(userIds).stream()
        .collect(Collectors.toMap(User::getId, User::getUsername));
    return rows.stream().map(r -> ResearchExportDto.from(r, names.get(r.getRequesterId()))).toList();
  }

  private static Optional<UUID> parseUuid(String s) {
    try {
      return Optional.of(UUID.fromString(s));
    } catch (IllegalArgumentException e) {
      return Optional.empty();
    }
  }
}
