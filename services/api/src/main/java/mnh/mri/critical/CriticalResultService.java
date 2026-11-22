package mnh.mri.critical;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.EnumMap;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import mnh.mri.audit.AuditService;
import mnh.mri.auth.repository.UserRepository;
import mnh.mri.critical.dto.CriticalDtos.CriticalResultDto;
import mnh.mri.critical.dto.CriticalDtos.EventDto;
import mnh.mri.critical.dto.CriticalDtos.FlagRequest;
import mnh.mri.critical.dto.CriticalDtos.FlagResult;
import mnh.mri.critical.dto.CriticalDtos.LinkView;
import mnh.mri.critical.dto.CriticalDtos.Summary;
import mnh.mri.critical.dto.CriticalDtos.VerbalAckRequest;
import mnh.mri.critical.entity.CriticalResult;
import mnh.mri.critical.entity.CriticalResultEvent;
import mnh.mri.critical.entity.CriticalSeverity;
import mnh.mri.critical.entity.CriticalStatus;
import mnh.mri.critical.repository.CriticalResultEventRepository;
import mnh.mri.critical.repository.CriticalResultRepository;
import mnh.mri.study.entity.Study;
import mnh.mri.study.repository.StudyRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/**
 * Closed-loop communication of critical imaging results.
 *
 * <ul>
 *   <li>Flag → the clinician is emailed a single-use acknowledgement link (or, if that is not
 *       possible, the flag says so and the radiologist must phone).</li>
 *   <li>The loop closes when the clinician acknowledges via the link, or the radiologist
 *       documents a call in which the clinician read the finding back.</li>
 *   <li>Unacknowledged results escalate on a schedule until acknowledged.</li>
 * </ul>
 * Every step is recorded as an event and audited.
 */
@Service
public class CriticalResultService {

  private static final Logger log = LoggerFactory.getLogger(CriticalResultService.class);
  private static final SecureRandom RANDOM = new SecureRandom();

  private final CriticalResultRepository repo;
  private final CriticalResultEventRepository events;
  private final StudyRepository studyRepo;
  private final UserRepository userRepo;
  private final CriticalResultNotifier notifier;
  private final AuditService audit;
  private final Map<CriticalSeverity, Duration> ackTarget = new EnumMap<>(CriticalSeverity.class);
  private final Map<CriticalSeverity, Duration> escalateEvery = new EnumMap<>(CriticalSeverity.class);
  private final List<String> escalationEmails;
  private final Duration linkValidity;

  public CriticalResultService(
      CriticalResultRepository repo, CriticalResultEventRepository events, StudyRepository studyRepo,
      UserRepository userRepo, CriticalResultNotifier notifier, AuditService audit,
      @Value("${critical.ack-minutes.critical:60}") long ackCritical,
      @Value("${critical.ack-minutes.urgent:360}") long ackUrgent,
      @Value("${critical.ack-minutes.unexpected:4320}") long ackUnexpected,
      @Value("${critical.escalate-every-minutes.critical:15}") long escCritical,
      @Value("${critical.escalate-every-minutes.urgent:60}") long escUrgent,
      @Value("${critical.escalate-every-minutes.unexpected:720}") long escUnexpected,
      @Value("${critical.escalation-emails:}") String escalationEmails,
      @Value("${critical.link-valid-days:7}") long linkValidDays) {
    this.repo = repo;
    this.events = events;
    this.studyRepo = studyRepo;
    this.userRepo = userRepo;
    this.notifier = notifier;
    this.audit = audit;
    ackTarget.put(CriticalSeverity.CRITICAL, Duration.ofMinutes(ackCritical));
    ackTarget.put(CriticalSeverity.URGENT, Duration.ofMinutes(ackUrgent));
    ackTarget.put(CriticalSeverity.UNEXPECTED, Duration.ofMinutes(ackUnexpected));
    escalateEvery.put(CriticalSeverity.CRITICAL, Duration.ofMinutes(escCritical));
    escalateEvery.put(CriticalSeverity.URGENT, Duration.ofMinutes(escUrgent));
    escalateEvery.put(CriticalSeverity.UNEXPECTED, Duration.ofMinutes(escUnexpected));
    this.escalationEmails = Arrays.stream(escalationEmails.split(","))
        .map(String::trim).filter(s -> !s.isEmpty()).toList();
    this.linkValidity = Duration.ofDays(linkValidDays);
  }

  // ── Flag ─────────────────────────────────────────────────────────────────

  public FlagResult flag(UUID studyId, FlagRequest req, UUID userId) {
    Study study = studyRepo.findById(studyId).filter(s -> s.getDeletedAt() == null)
        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Study not found"));
    Instant now = Instant.now();
    String token = newToken();

    CriticalResult cr = new CriticalResult();
    cr.setStudyId(study.getId());
    cr.setSeverity(req.severity());
    cr.setFinding(req.finding().trim());
    cr.setRecipientName(req.recipientName().trim());
    cr.setRecipientEmail(blankToNull(req.recipientEmail()));
    cr.setRecipientPhone(blankToNull(req.recipientPhone()));
    cr.setFlaggedBy(userId);
    cr.setFlaggedAt(now);
    cr.setAckDueAt(now.plus(ackTarget.get(req.severity())));
    cr.setNextEscalationAt(cr.getAckDueAt());
    cr.setAckTokenHash(sha256(token));
    cr.setAckTokenExpiresAt(now.plus(linkValidity));
    cr = repo.save(cr);
    event(cr, "FLAGGED", req.severity() + " for " + cr.getRecipientName(), userId, null);
    audit.log("CRITICAL_RESULT_FLAGGED", "SUCCESS", userId, "critical_result", cr.getId().toString(), null, null);

    CriticalResultNotifier.Outcome sent = notifier.notifyRecipient(cr, study.getAccessionNumber(), token);
    event(cr, sent.sent() ? "NOTIFIED" : "NOT_NOTIFIED", sent.detail(), null, null);
    if (!sent.sent()) {
      log.warn("Critical result {} flagged but clinician NOT notified automatically: {}", cr.getId(), sent.detail());
    }
    String detail = sent.sent() ? sent.detail()
        : sent.detail() + " — phone the clinician now and record the call (with read-back).";
    return new FlagResult(toDto(cr, study, false), sent.sent(), detail);
  }

  // ── Close the loop ───────────────────────────────────────────────────────

  public LinkView viewByToken(String token) {
    CriticalResult cr = byToken(token);
    Study study = studyRepo.findById(cr.getStudyId()).orElse(null);
    return new LinkView(cr.getSeverity(), cr.getFinding(),
        study != null ? study.getAccessionNumber() : null,
        study != null ? study.getPatientId() : null,
        study != null ? study.getPatientName() : null,
        cr.getFlaggedAt(), cr.getAckDueAt(), cr.getStatus(), cr.getAcknowledgedAt(), cr.getAcknowledgedByName());
  }

  /** Acknowledgement through the emailed link. Single use; repeat calls report the existing acknowledgement. */
  public synchronized LinkView acknowledgeByLink(String token, String acknowledgedBy) {
    CriticalResult cr = byToken(token);
    if (cr.getStatus() == CriticalStatus.OPEN) {
      close(cr, "LINK", acknowledgedBy.trim(), null, "Acknowledged through the emailed link");
    }
    return viewByToken(token);
  }

  /** The radiologist documents a phone call / in-person handover with read-back. */
  public synchronized CriticalResultDto documentVerbal(UUID id, VerbalAckRequest req, UUID userId) {
    CriticalResult cr = requireOpen(id);
    String detail = "Communicated directly to " + req.receivedBy().trim() + "; finding read back"
        + (req.notes() != null && !req.notes().isBlank() ? ". " + req.notes().trim() : "");
    close(cr, "VERBAL", req.receivedBy().trim(), userId, detail);
    return detail(id);
  }

  public synchronized CriticalResultDto cancel(UUID id, String reason, UUID userId) {
    CriticalResult cr = requireOpen(id);
    cr.setStatus(CriticalStatus.CANCELLED);
    cr.setCancelReason(reason.trim());
    cr.setAckTokenHash(null);
    cr.setNextEscalationAt(null);
    repo.save(cr);
    event(cr, "CANCELLED", reason.trim(), userId, null);
    audit.log("CRITICAL_RESULT_CANCELLED", "SUCCESS", userId, "critical_result", id.toString(), null, null);
    return detail(id);
  }

  // ── Escalation ───────────────────────────────────────────────────────────

  @Scheduled(initialDelayString = "${critical.escalation-initial-delay-ms:30000}",
      fixedDelayString = "${critical.escalation-check-ms:60000}")
  public void escalateOverdue() {
    Instant now = Instant.now();
    for (CriticalResult cr : repo.findByStatusAndNextEscalationAtLessThanEqual(CriticalStatus.OPEN, now)) {
      try {
        escalate(cr, now);
      } catch (RuntimeException e) {
        log.error("Escalation of critical result {} failed: {}", cr.getId(), e.getMessage());
      }
    }
  }

  synchronized void escalate(CriticalResult cr, Instant now) {
    CriticalResult fresh = repo.findById(cr.getId()).orElse(null);
    if (fresh == null || fresh.getStatus() != CriticalStatus.OPEN) return;   // closed meanwhile
    fresh.setEscalationLevel((short) (fresh.getEscalationLevel() + 1));
    fresh.setNextEscalationAt(now.plus(escalateEvery.get(fresh.getSeverity())));
    repo.save(fresh);

    List<String> to = new ArrayList<>(escalationEmails);
    userRepo.findById(fresh.getFlaggedBy()).map(u -> u.getEmail()).ifPresent(to::add);
    String accession = studyRepo.findById(fresh.getStudyId()).map(Study::getAccessionNumber).orElse(null);
    CriticalResultNotifier.Outcome sent = notifier.notifyEscalation(fresh, accession, to);
    event(fresh, "ESCALATED", "Level " + fresh.getEscalationLevel() + ": " + sent.detail(), null, null);
    audit.log("CRITICAL_RESULT_ESCALATED", sent.sent() ? "SUCCESS" : "FAILURE", null, "critical_result",
        fresh.getId().toString(), null, null);
    log.warn("Critical result {} unacknowledged — escalated to level {} ({})", fresh.getId(),
        fresh.getEscalationLevel(), sent.detail());
  }

  // ── Queries ──────────────────────────────────────────────────────────────

  public List<CriticalResultDto> list(CriticalStatus status) {
    List<CriticalResult> rows = status != null
        ? repo.findByStatusOrderByAckDueAtAsc(status)
        : repo.findByFlaggedAtAfterOrderByFlaggedAtDesc(Instant.now().minus(Duration.ofDays(30)));
    return rows.stream().map(cr -> toDto(cr, studyRepo.findById(cr.getStudyId()).orElse(null), false)).toList();
  }

  public List<CriticalResultDto> forStudy(UUID studyId) {
    Study study = studyRepo.findById(studyId).orElse(null);
    return repo.findByStudyIdOrderByFlaggedAtDesc(studyId).stream().map(cr -> toDto(cr, study, true)).toList();
  }

  public CriticalResultDto detail(UUID id) {
    CriticalResult cr = repo.findById(id)
        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Critical result not found"));
    return toDto(cr, studyRepo.findById(cr.getStudyId()).orElse(null), true);
  }

  public Summary summary() {
    return new Summary(repo.countByStatus(CriticalStatus.OPEN),
        repo.countByStatusAndAckDueAtBefore(CriticalStatus.OPEN, Instant.now()));
  }

  // ── Helpers ──────────────────────────────────────────────────────────────

  private void close(CriticalResult cr, String method, String byName, UUID userId, String detail) {
    cr.setStatus(CriticalStatus.ACKNOWLEDGED);
    cr.setAcknowledgedAt(Instant.now());
    cr.setAcknowledgedByName(byName);
    cr.setAcknowledgedMethod(method);
    // The link stays readable until it expires (the clinician can re-open it and see it was
    // acknowledged); acknowledging only works while the result is OPEN, so it is single use.
    cr.setNextEscalationAt(null);
    repo.save(cr);
    event(cr, "ACKNOWLEDGED", detail, userId, byName);
    audit.log("CRITICAL_RESULT_ACKNOWLEDGED", "SUCCESS", userId, "critical_result", cr.getId().toString(), null, null);
  }

  private CriticalResult byToken(String token) {
    if (token == null || token.length() < 20) {
      throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Invalid or expired link");
    }
    CriticalResult cr = repo.findByAckTokenHash(sha256(token)).orElseThrow(() ->
        new ResponseStatusException(HttpStatus.NOT_FOUND, "Invalid or already used link"));
    if (cr.getAckTokenExpiresAt() != null && cr.getAckTokenExpiresAt().isBefore(Instant.now())) {
      throw new ResponseStatusException(HttpStatus.GONE, "This link has expired — contact the radiology department");
    }
    return cr;
  }

  private CriticalResult requireOpen(UUID id) {
    CriticalResult cr = repo.findById(id)
        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Critical result not found"));
    if (cr.getStatus() != CriticalStatus.OPEN) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, "This critical result is already " + cr.getStatus());
    }
    return cr;
  }

  private void event(CriticalResult cr, String type, String detail, UUID userId, String name) {
    events.save(CriticalResultEvent.of(cr.getId(), type, detail, userId, name));
  }

  private CriticalResultDto toDto(CriticalResult cr, Study study, boolean withEvents) {
    List<EventDto> ev = withEvents
        ? events.findByCriticalResultIdOrderByOccurredAtAsc(cr.getId()).stream()
            .map(e -> new EventDto(e.getEventType(), e.getDetail(), e.getActorUserId(), e.getActorName(), e.getOccurredAt()))
            .toList()
        : List.of();
    return new CriticalResultDto(cr.getId(), cr.getStudyId(),
        study != null ? study.getAccessionNumber() : null, study != null ? study.getPatientId() : null,
        study != null ? study.getPatientName() : null, cr.getSeverity(), cr.getFinding(), cr.getRecipientName(),
        cr.getRecipientEmail(), cr.getRecipientPhone(), cr.getStatus(), cr.getFlaggedBy(), cr.getFlaggedAt(),
        cr.getAckDueAt(), cr.isOverdue(Instant.now()), cr.getAcknowledgedAt(), cr.getAcknowledgedByName(),
        cr.getAcknowledgedMethod(), cr.getEscalationLevel(), cr.getCancelReason(), ev);
  }

  static String newToken() {
    byte[] b = new byte[32];
    RANDOM.nextBytes(b);
    return Base64.getUrlEncoder().withoutPadding().encodeToString(b);
  }

  static String sha256(String s) {
    try {
      return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(s.getBytes(StandardCharsets.UTF_8)));
    } catch (NoSuchAlgorithmException e) {
      throw new IllegalStateException(e);
    }
  }

  private static String blankToNull(String s) {
    return s == null || s.isBlank() ? null : s.trim();
  }
}
