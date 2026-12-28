package mnh.mri.report;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.NoSuchElementException;
import java.util.Optional;
import java.util.UUID;
import mnh.mri.audit.AuditService;
import mnh.mri.auth.entity.AuditLog;
import mnh.mri.auth.entity.User;
import mnh.mri.auth.repository.AuditLogRepository;
import mnh.mri.auth.repository.UserRepository;
import mnh.mri.common.AfterCommit;
import mnh.mri.report.DicomSrService.Copies;
import mnh.mri.report.DicomSrService.SrRef;
import mnh.mri.report.entity.Addendum;
import mnh.mri.report.entity.Report;
import mnh.mri.report.entity.ReportStatus;
import mnh.mri.report.repository.AddendumRepository;
import mnh.mri.report.repository.ReportRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.RestClientException;

/**
 * Keeps the PACS copy of each signed report up to date, and records on the report which SR that is.
 *
 * <p>A report's copy is written in a transaction that holds its row, so two requests (an addendum and the backfill,
 * say) cannot write it twice.
 */
@Service
public class ReportSrService {

  private static final Logger log = LoggerFactory.getLogger(ReportSrService.class);

  private static final String STORE_ACTION = "REPORT_SR_STORED";

  public enum Outcome {
    /** A new SR was written. */
    STORED,
    /** The PACS already held it; only the record was missing. */
    ALREADY_IN_PACS,
    /** The recorded SR already holds the report and all its addenda. */
    UP_TO_DATE
  }

  public record Failure(UUID reportId, String reason) {}

  /** What one backfill run did. */
  public record Backfill(int stored, int alreadyInPacs, List<Failure> failed) {}

  private record Result(Outcome outcome, SrRef sr, int addenda) {}

  private final ReportRepository reportRepo;
  private final AddendumRepository addendumRepo;
  private final AuditLogRepository auditLogRepo;
  private final UserRepository userRepo;
  private final DicomSrService dicomSr;
  private final AuditService auditService;
  private final TransactionTemplate ownTransaction;

  public ReportSrService(
      ReportRepository reportRepo,
      AddendumRepository addendumRepo,
      AuditLogRepository auditLogRepo,
      UserRepository userRepo,
      DicomSrService dicomSr,
      AuditService auditService,
      PlatformTransactionManager transactions) {
    this.reportRepo = reportRepo;
    this.addendumRepo = addendumRepo;
    this.auditLogRepo = auditLogRepo;
    this.userRepo = userRepo;
    this.dicomSr = dicomSr;
    this.auditService = auditService;
    this.ownTransaction = new TransactionTemplate(transactions);
    this.ownTransaction.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
  }

  /**
   * Writes the report's copy once the current transaction has committed. Never fails the caller: what was signed or
   * added stays so, and {@link #backfill} writes a copy that could not be written now.
   *
   * @param signer user name of whoever signed, or null to take it from the audit log
   * @param actorId who caused the write
   */
  public void storeAfterCommit(UUID reportId, String signer, UUID actorId) {
    AfterCommit.run(() -> {
      try {
        store(reportId, signer, actorId);
      } catch (RuntimeException e) {
        log.warn("No PACS copy of report {} was written: {}", reportId, e.getMessage(), e);
      }
    });
  }

  /**
   * Writes the copy of a signed report if the PACS does not already hold it as it stands.
   *
   * @param signer user name of whoever signed, or null to take it from the audit log
   * @param actorId who caused the write
   * @throws ReportSrException if the copy could not be written; nothing is recorded then
   */
  public Outcome store(UUID reportId, String signer, UUID actorId) {
    try {
      Result result = ownTransaction.execute(status -> storeLocked(reportId, signer));
      if (result.outcome() != Outcome.UP_TO_DATE) {
        auditService.log(STORE_ACTION, "SUCCESS", actorId, "report", reportId.toString(), null, null, Map.of(
            "addenda", String.valueOf(result.addenda()), "sopInstanceUid", result.sr().sopInstanceUid()));
      }
      return result.outcome();
    } catch (RuntimeException e) {
      ReportSrException failure = e instanceof ReportSrException known ? known : new ReportSrException(reason(e), e);
      auditService.log(STORE_ACTION, "FAILURE", actorId, "report", reportId.toString(), null, null,
          Map.of("reason", failure.getMessage()));
      throw failure;
    }
  }

  /** Writes every copy that signed reports still lack. Running it again writes only what is still missing. */
  public Backfill backfill(UUID adminId, String ip, String userAgent) {
    int stored = 0;
    int alreadyInPacs = 0;
    List<Failure> failed = new ArrayList<>();
    for (UUID reportId : reportRepo.findIdsWithoutCurrentSr()) {
      try {
        Outcome outcome = store(reportId, null, adminId);
        if (outcome == Outcome.STORED) {
          stored++;
        } else if (outcome == Outcome.ALREADY_IN_PACS) {
          alreadyInPacs++;
        }
      } catch (ReportSrException e) {
        log.warn("Backfill: no PACS copy of report {}: {}", reportId, e.getMessage(), e);
        failed.add(new Failure(reportId, e.getMessage()));
      }
    }
    auditService.log("REPORT_SR_BACKFILL", failed.isEmpty() ? "SUCCESS" : "FAILURE", adminId, "report", null, ip,
        userAgent, Map.of(
            "stored", String.valueOf(stored),
            "alreadyInPacs", String.valueOf(alreadyInPacs),
            "failed", String.valueOf(failed.size())));
    return new Backfill(stored, alreadyInPacs, failed);
  }

  private Result storeLocked(UUID reportId, String knownSigner) {
    Report report = reportRepo.lockById(reportId)
        .orElseThrow(() -> new ReportSrException("The report no longer exists"));
    if (report.getStatus() != ReportStatus.SIGNED) {
      throw new ReportSrException("The report is not signed");
    }
    List<Addendum> addenda = addendumRepo.findByReportIdOrderByCreatedAtAsc(reportId);
    boolean recorded = report.getSrSopInstanceUid() != null;
    if (recorded && report.getSrAddendumCount() >= addenda.size()) {
      return new Result(Outcome.UP_TO_DATE, null, addenda.size());
    }
    String signer = knownSigner != null ? knownSigner : signerOnRecord(report);

    List<SrRef> predecessors;
    if (recorded) {
      predecessors = List.of(new SrRef(report.getSrSeriesInstanceUid(), report.getSrSopInstanceUid()));
    } else {
      // A copy can be in the PACS without a record of it: written before records were kept, or never committed.
      Copies copies = dicomSr.findCopies(report, addenda, signer);
      if (copies.current().isPresent()) {
        record(reportId, copies.current().get(), addenda.size());
        return new Result(Outcome.ALREADY_IN_PACS, copies.current().get(), addenda.size());
      }
      predecessors = copies.others();
    }
    SrRef sr = dicomSr.store(report, addenda, signer, predecessors);
    record(reportId, sr, addenda.size());
    return new Result(Outcome.STORED, sr, addenda.size());
  }

  private void record(UUID reportId, SrRef sr, int addenda) {
    reportRepo.recordSr(reportId, sr.seriesInstanceUid(), sr.sopInstanceUid(), addenda, Instant.now());
  }

  /**
   * The signer according to the audit log. An entry older than the signature belongs to an attempt that was never
   * committed; if the entries from then on name more than one person, who signed is not known.
   */
  private String signerOnRecord(Report report) {
    List<AuditLog> signings = auditLogRepo
        .findByActionAndOutcomeAndResourceTypeAndResourceId(
            "REPORT_SIGNED", "SUCCESS", "report", report.getId().toString())
        .stream()
        .filter(entry -> !entry.getCreatedAt().isBefore(report.getSignedAt()))
        .toList();
    boolean onePerson = !signings.isEmpty()
        && signings.stream().allMatch(entry -> entry.getUserId() != null)
        && signings.stream().map(AuditLog::getUserId).distinct().count() == 1;
    return Optional.ofNullable(onePerson ? signings.get(0).getUserId() : null)
        .flatMap(userRepo::findById)
        .map(User::getUsername)
        .orElseThrow(() -> new ReportSrException("The audit log does not say who signed this report"));
  }

  private static String reason(RuntimeException e) {
    if (e instanceof HttpClientErrorException.NotFound) {
      return "The study is not in the PACS";
    }
    if (e instanceof RestClientException) {
      return "The PACS could not be reached or refused the request. Check the PACS, then run the backfill again";
    }
    if (e instanceof NoSuchElementException) {
      return "The study has no images in the PACS";
    }
    return "Unexpected error; see the server log";
  }
}
