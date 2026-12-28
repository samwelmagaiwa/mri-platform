package mnh.mri.peerreview;

import java.time.Instant;
import java.util.List;
import java.util.UUID;
import mnh.mri.audit.AuditService;
import mnh.mri.auth.entity.User;
import mnh.mri.auth.repository.UserRepository;
import mnh.mri.peerreview.dto.CompletePeerReviewRequest;
import mnh.mri.peerreview.dto.PeerReviewDto;
import mnh.mri.peerreview.dto.RequestPeerReviewRequest;
import mnh.mri.peerreview.entity.PeerReview;
import mnh.mri.peerreview.entity.PeerReviewStatus;
import mnh.mri.peerreview.repository.PeerReviewRepository;
import mnh.mri.report.entity.Report;
import mnh.mri.report.entity.ReportStatus;
import mnh.mri.report.repository.ReportRepository;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class PeerReviewService {

  private final PeerReviewRepository peerReviewRepo;
  private final ReportRepository reportRepo;
  private final UserRepository userRepo;
  private final AuditService auditService;

  public PeerReviewService(
      PeerReviewRepository peerReviewRepo,
      ReportRepository reportRepo,
      UserRepository userRepo,
      AuditService auditService) {
    this.peerReviewRepo = peerReviewRepo;
    this.reportRepo = reportRepo;
    this.userRepo = userRepo;
    this.auditService = auditService;
  }

  @Transactional(readOnly = true)
  public List<PeerReviewDto> listPending() {
    return peerReviewRepo.findAllByStatus(PeerReviewStatus.PENDING).stream()
        .map(PeerReviewDto::from)
        .toList();
  }

  @Transactional(readOnly = true)
  public List<PeerReviewDto> listMyPending(UUID assignedToId) {
    return peerReviewRepo.findByAssignedToIdAndStatus(assignedToId, PeerReviewStatus.PENDING).stream()
        .map(PeerReviewDto::from)
        .toList();
  }

  @Transactional(readOnly = true)
  public PeerReviewDto getForReport(UUID reportId) {
    return peerReviewRepo.findByReportId(reportId)
        .map(PeerReviewDto::from)
        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "No peer review for this report"));
  }

  @Transactional
  public PeerReviewDto request(UUID reportId, RequestPeerReviewRequest req, UUID requesterId, String ip, String ua) {
    Report report = reportRepo.findById(reportId)
        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Report not found"));

    if (report.getStatus() != ReportStatus.SIGNED) {
      throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT, "Only signed reports can be peer-reviewed");
    }

    if (peerReviewRepo.findByReportId(reportId).isPresent()) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, "A peer review already exists for this report");
    }

    User requester = userRepo.findById(requesterId)
        .orElseThrow(() -> new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "Requester not found"));

    PeerReview pr = new PeerReview();
    pr.setReport(report);
    pr.setRequestedBy(requester);

    if (req.assignedToId() != null) {
      User assignee = userRepo.findById(req.assignedToId())
          .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Assigned radiologist not found"));
      // Prevent self-review
      if (assignee.getId().equals(report.getAuthor().getId())) {
        throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT, "Cannot assign the original report author as peer reviewer");
      }
      pr.setAssignedTo(assignee);
    }

    PeerReview saved = peerReviewRepo.save(pr);
    auditService.log("PEER_REVIEW_REQUESTED", "SUCCESS", requesterId, "peer_review",
        saved.getId().toString(), ip, ua);
    return PeerReviewDto.from(saved);
  }

  @Transactional
  public PeerReviewDto complete(UUID reviewId, CompletePeerReviewRequest req, UUID reviewerId, String ip, String ua) {
    PeerReview pr = peerReviewRepo.findById(reviewId)
        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Peer review not found"));

    if (pr.getStatus() != PeerReviewStatus.PENDING) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, "Peer review is already completed");
    }

    if (req.outcome() == PeerReviewStatus.PENDING) {
      throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT, "Outcome must be AGREED or DISAGREED");
    }

    // If assigned, only the assignee can complete it (unless no assignee yet)
    if (pr.getAssignedTo() != null && !pr.getAssignedTo().getId().equals(reviewerId)) {
      throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Only the assigned reviewer can complete this review");
    }

    pr.setStatus(req.outcome());
    pr.setNotes(req.notes());
    pr.setCompletedAt(Instant.now());

    // If not previously assigned, record who completed it
    if (pr.getAssignedTo() == null) {
      userRepo.findById(reviewerId).ifPresent(pr::setAssignedTo);
    }

    PeerReview saved = peerReviewRepo.save(pr);
    auditService.log("PEER_REVIEW_COMPLETED", req.outcome().name(), reviewerId, "peer_review",
        saved.getId().toString(), ip, ua);
    return PeerReviewDto.from(saved);
  }
}
