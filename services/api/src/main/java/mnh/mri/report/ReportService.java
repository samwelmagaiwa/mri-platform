package mnh.mri.report;

import java.time.Instant;
import java.util.List;
import java.util.UUID;
import mnh.mri.audit.AuditService;
import mnh.mri.auth.entity.User;
import mnh.mri.auth.repository.UserRepository;
import mnh.mri.common.AfterCommit;
import mnh.mri.notification.NotificationService;
import mnh.mri.report.dto.AddendumRequest;
import mnh.mri.report.dto.ReportDto;
import mnh.mri.report.dto.ReportSaveRequest;
import mnh.mri.report.entity.Addendum;
import mnh.mri.report.entity.Report;
import mnh.mri.report.entity.ReportStatus;
import mnh.mri.report.pdf.PdfReportService;
import mnh.mri.report.repository.AddendumRepository;
import mnh.mri.report.repository.ReportRepository;
import mnh.mri.study.entity.Study;
import mnh.mri.study.entity.StudyStatus;
import mnh.mri.study.repository.StudyRepository;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import java.util.List;

@Service
public class ReportService {

  private final ReportRepository reportRepo;
  private final AddendumRepository addendumRepo;
  private final StudyRepository studyRepo;
  private final UserRepository userRepo;
  private final AuditService auditService;
  private final NotificationService notificationService;
  private final ReportSrService reportSrService;

  public ReportService(
      ReportRepository reportRepo,
      AddendumRepository addendumRepo,
      StudyRepository studyRepo,
      UserRepository userRepo,
      AuditService auditService,
      NotificationService notificationService,
      ReportSrService reportSrService) {
    this.reportRepo = reportRepo;
    this.addendumRepo = addendumRepo;
    this.studyRepo = studyRepo;
    this.userRepo = userRepo;
    this.auditService = auditService;
    this.notificationService = notificationService;
    this.reportSrService = reportSrService;
  }

  /** The study's report, or empty when nothing has been written yet (the normal case for new studies). */
  @Transactional(readOnly = true)
  public java.util.Optional<ReportDto> findReport(UUID studyId) {
    return reportRepo.findByStudyId(studyId)
        .map(r -> ReportDto.from(r, addendumRepo.findByReportIdOrderByCreatedAtAsc(r.getId())));
  }

  @Transactional
  public ReportDto saveReport(UUID studyId, ReportSaveRequest request, UUID authorId) {
    Study study =
        studyRepo
            .findById(studyId)
            .orElseThrow(
                () -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Study not found"));

    User author =
        userRepo
            .findById(authorId)
            .orElseThrow(
                () ->
                    new ResponseStatusException(
                        HttpStatus.INTERNAL_SERVER_ERROR, "Author not found"));

    Report report =
        reportRepo
            .findByStudyId(studyId)
            .orElseGet(
                () -> {
                  Report r = new Report();
                  r.setStudy(study);
                  r.setAuthor(author);
                  return r;
                });

    if (report.getStatus() == ReportStatus.SIGNED) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, "Cannot edit a signed report");
    }

    if (request.content() != null) {
      report.setContent(request.content());
    }
    report.setImpression(request.impression());

    // Advance status to IN_REVIEW on first save
    if (study.getStatus() == StudyStatus.ASSIGNED || study.getStatus() == StudyStatus.RECEIVED) {
      study.setStatus(StudyStatus.IN_REVIEW);
      studyRepo.save(study);
    }

    Report saved = reportRepo.save(report);
    auditService.log(
        "REPORT_DRAFT_SAVED", "SUCCESS", authorId, "report", saved.getId().toString(), null, null);
    return ReportDto.from(
        saved, addendumRepo.findByReportIdOrderByCreatedAtAsc(saved.getId()));
  }

  @Transactional
  public ReportDto signReport(UUID studyId, UUID authorId) {
    Report report =
        reportRepo
            .findByStudyId(studyId)
            .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "No report found"));

    if (report.getStatus() == ReportStatus.SIGNED) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, "Report is already signed");
    }

    if (report.getContent().isBlank()) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Cannot sign an empty report");
    }

    User signer =
        userRepo
            .findById(authorId)
            .orElseThrow(
                () ->
                    new ResponseStatusException(
                        HttpStatus.INTERNAL_SERVER_ERROR, "Signer not found"));

    report.setStatus(ReportStatus.SIGNED);
    report.setSignedAt(Instant.now());

    Study study = report.getStudy();
    study.setStatus(StudyStatus.REPORTED);
    studyRepo.save(study);

    Report saved = reportRepo.save(report);
    List<Addendum> addenda = addendumRepo.findByReportIdOrderByCreatedAtAsc(saved.getId());

    auditService.log(
        "REPORT_SIGNED", "SUCCESS", authorId, "report", saved.getId().toString(), null, null);

    // Notify assigned radiologist / requesters that report is ready
    var notice = new NotificationService.ReportSignedNotice(
        study.getId(), study.getPatientId(), study.getPatientName(), saved.getAuthor().getUsername());
    AfterCommit.run(() -> notificationService.notifyReportSigned(notice));

    // The PACS copy (DICOM SR), once the signature is committed; signing succeeds even if it cannot be written.
    reportSrService.storeAfterCommit(saved.getId(), signer.getUsername(), authorId);

    return ReportDto.from(saved, addenda);
  }

  @Transactional
  public ReportDto addAddendum(UUID studyId, AddendumRequest request, UUID authorId) {
    Report report =
        reportRepo
            .findByStudyId(studyId)
            .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "No report found"));

    if (report.getStatus() != ReportStatus.SIGNED) {
      throw new ResponseStatusException(
          HttpStatus.BAD_REQUEST, "Addenda can only be added to signed reports");
    }

    User author =
        userRepo
            .findById(authorId)
            .orElseThrow(
                () ->
                    new ResponseStatusException(
                        HttpStatus.INTERNAL_SERVER_ERROR, "Author not found"));

    Addendum addendum = new Addendum();
    addendum.setReport(report);
    addendum.setAuthor(author);
    addendum.setContent(request.content());
    addendumRepo.save(addendum);

    auditService.log(
        "ADDENDUM_ADDED", "SUCCESS", authorId, "report", report.getId().toString(), null, null);
    // A new SR holding the addendum too supersedes the one in the PACS.
    reportSrService.storeAfterCommit(report.getId(), null, authorId);
    List<Addendum> allAddenda = addendumRepo.findByReportIdOrderByCreatedAtAsc(report.getId());
    return ReportDto.from(report, allAddenda);
  }

  /** Report status of a study, or empty when no report has been written. */
  @Transactional(readOnly = true)
  public java.util.Optional<ReportStatus> reportStatus(UUID studyId) {
    return reportRepo.findByStudyId(studyId).map(Report::getStatus);
  }

  /** A signed report rendered as PDF, with its id for the caller's audit record. */
  public record SignedReportPdf(UUID reportId, byte[] pdf) {}

  /**
   * The signed report (with addenda) as PDF, or empty while the report is missing or a draft.
   * Runs in its own transaction so it works off the request thread (disc burning); not
   * audited here, because only the caller knows where the PDF goes.
   */
  @Transactional(readOnly = true)
  public java.util.Optional<SignedReportPdf> signedReportPdf(UUID studyId, PdfReportService pdfService) {
    return reportRepo.findByStudyId(studyId)
        .filter(r -> r.getStatus() == ReportStatus.SIGNED)
        .map(r -> new SignedReportPdf(r.getId(),
            pdfService.generate(r, addendumRepo.findByReportIdOrderByCreatedAtAsc(r.getId()))));
  }

  /**
   * Renders the signed report as PDF and records who downloaded or printed it.
   *
   * @param forPrint {@code true} when opened in the browser for printing
   */
  @Transactional(readOnly = true)
  public byte[] generatePdf(
      UUID studyId, PdfReportService pdfService, UUID userId, boolean forPrint, String ip, String userAgent) {
    Report report = reportRepo.findByStudyId(studyId)
        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "No report found"));
    if (report.getStatus() != ReportStatus.SIGNED) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Report is not signed yet");
    }
    List<Addendum> addenda = addendumRepo.findByReportIdOrderByCreatedAtAsc(report.getId());
    byte[] pdf = pdfService.generate(report, addenda);
    auditService.log(forPrint ? "REPORT_PDF_PRINTED" : "REPORT_PDF_DOWNLOADED", "SUCCESS",
        userId, "report", report.getId().toString(), ip, userAgent);
    return pdf;
  }
}
