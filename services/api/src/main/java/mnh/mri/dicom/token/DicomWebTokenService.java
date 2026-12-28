package mnh.mri.dicom.token;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import mnh.mri.audit.AuditService;
import mnh.mri.auth.entity.Role;
import mnh.mri.auth.entity.User;
import mnh.mri.auth.repository.UserRepository;
import mnh.mri.dicom.token.dto.CreateDicomWebTokenRequest;
import mnh.mri.dicom.token.dto.DicomWebTokenDto;
import mnh.mri.dicom.token.dto.IssuedDicomWebTokenDto;
import mnh.mri.dicom.token.entity.DicomWebToken;
import mnh.mri.dicom.token.repository.DicomWebTokenRepository;
import mnh.mri.study.entity.Study;
import mnh.mri.study.repository.StudyRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/**
 * Issues, checks and revokes DICOMweb tokens for desktop viewers (3D Slicer).
 *
 * <p>Tokens are opaque random strings; only their SHA-256 hash is stored, so a
 * database leak does not expose usable tokens. Every check re-reads the owner,
 * so deactivating a user or removing their role disables their tokens at once.
 */
@Service
public class DicomWebTokenService {

  private static final Logger log = LoggerFactory.getLogger(DicomWebTokenService.class);

  /** Prefix that tells the auth filter a bearer value is a DICOMweb token, not a JWT. */
  public static final String TOKEN_PREFIX = "mnhdw_";

  /** Roles that read images (clinicians are patient-restricted and excluded). */
  static final Set<String> ALLOWED_ROLES = Set.of("ADMIN", "RADIOLOGIST", "RADIOLOGY_HOD");

  static final int MAX_ACTIVE_PERSONAL_TOKENS = 5;
  static final Duration LAUNCH_TOKEN_LIFETIME = Duration.ofHours(1);
  private static final Duration LAST_USED_RESOLUTION = Duration.ofMinutes(5);
  /** One audit entry per token and study within this window (Slicer makes many requests). */
  private static final Duration ACCESS_AUDIT_WINDOW = Duration.ofMinutes(15);
  private static final Duration EXPIRED_RETENTION = Duration.ofDays(30);

  private final SecureRandom random = new SecureRandom();
  private final Map<String, Instant> recentAccessAudits = new ConcurrentHashMap<>();

  private final DicomWebTokenRepository tokenRepo;
  private final UserRepository userRepo;
  private final StudyRepository studyRepo;
  private final AuditService auditService;

  public DicomWebTokenService(
      DicomWebTokenRepository tokenRepo,
      UserRepository userRepo,
      StudyRepository studyRepo,
      AuditService auditService) {
    this.tokenRepo = tokenRepo;
    this.userRepo = userRepo;
    this.studyRepo = studyRepo;
    this.auditService = auditService;
  }

  // ── Issue / list / revoke ────────────────────────────────────────────────────

  @Transactional
  public IssuedDicomWebTokenDto createPersonal(
      UUID userId, CreateDicomWebTokenRequest req, String ip, String userAgent) {
    if (tokenRepo.findActivePersonal(userId, Instant.now()).size() >= MAX_ACTIVE_PERSONAL_TOKENS) {
      throw new ResponseStatusException(HttpStatus.CONFLICT,
          "You already have " + MAX_ACTIVE_PERSONAL_TOKENS + " active tokens; revoke one first");
    }
    Instant expires = Instant.now().plus(Duration.ofDays(req.expiresInDays()));
    IssuedDicomWebTokenDto issued = issue(userId, req.name().trim(), null, expires);
    auditService.log("DICOMWEB_TOKEN_CREATED", "SUCCESS", userId,
        "dicomweb_token", issued.token().id().toString(), ip, userAgent);
    return issued;
  }

  /** One-hour, read-only token for a single study, used by "Open in 3D Slicer". */
  @Transactional
  public IssuedDicomWebTokenDto createLaunch(UUID userId, UUID studyId, String ip, String userAgent) {
    return createLaunch(userId, studyId, List.of(), ip, userAgent);
  }

  /**
   * Launch token limited to some series of the study (e.g. the analysed series plus
   * the AI segmentation), so Slicer downloads only those. Empty list = whole study.
   */
  @Transactional
  public IssuedDicomWebTokenDto createLaunch(
      UUID userId, UUID studyId, List<String> seriesUids, String ip, String userAgent) {
    Study study = studyRepo.findById(studyId)
        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Study not found"));
    String studyUid = study.getStudyInstanceUid();
    if (studyUid == null || studyUid.isBlank()) {
      throw new ResponseStatusException(HttpStatus.CONFLICT,
          "The study's DICOM identity has not been read from the PACS yet; try again shortly");
    }
    List<String> series = seriesUids == null ? List.of()
        : seriesUids.stream().map(String::trim).filter(s -> !s.isEmpty()).distinct().toList();
    IssuedDicomWebTokenDto issued = issue(userId,
        series.isEmpty() ? "3D Slicer launch" : "3D Slicer launch (" + series.size() + " series)",
        studyUid, series, Instant.now().plus(LAUNCH_TOKEN_LIFETIME));
    auditService.log("SLICER_LAUNCH", "SUCCESS", userId, "study", studyId.toString(), ip, userAgent);
    return issued;
  }

  @Transactional(readOnly = true)
  public List<DicomWebTokenDto> listPersonal(UUID userId) {
    return tokenRepo.findActivePersonal(userId, Instant.now()).stream()
        .map(DicomWebTokenDto::from)
        .toList();
  }

  @Transactional
  public void revoke(UUID userId, UUID tokenId, String ip, String userAgent) {
    DicomWebToken token = tokenRepo.findById(tokenId)
        .filter(t -> t.getUserId().equals(userId))
        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Token not found"));
    if (token.getRevokedAt() == null) {
      token.setRevokedAt(Instant.now());
      auditService.log("DICOMWEB_TOKEN_REVOKED", "SUCCESS", userId,
          "dicomweb_token", tokenId.toString(), ip, userAgent);
    }
  }

  private IssuedDicomWebTokenDto issue(UUID userId, String name, String studyUid, Instant expires) {
    return issue(userId, name, studyUid, List.of(), expires);
  }

  private IssuedDicomWebTokenDto issue(
      UUID userId, String name, String studyUid, List<String> seriesUids, Instant expires) {
    byte[] bytes = new byte[32];
    random.nextBytes(bytes);
    String secret = TOKEN_PREFIX + Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);

    DicomWebToken token = new DicomWebToken();
    token.setUserId(userId);
    token.setName(name);
    token.setTokenHash(sha256(secret));
    token.setTokenHint(secret.substring(secret.length() - 4));
    token.setStudyUid(studyUid);
    token.setSeriesUids(seriesUids.isEmpty() ? null : String.join(",", seriesUids));
    token.setExpiresAt(expires);
    tokenRepo.save(token);
    return new IssuedDicomWebTokenDto(DicomWebTokenDto.from(token), secret, studyUid);
  }

  // ── Authentication (called by DicomWebTokenFilter) ───────────────────────────

  /** The grant for a raw bearer value, or empty if the token is unknown, expired, revoked or its owner may no longer use it. */
  @Transactional(readOnly = true)
  public Optional<DicomWebTokenGrant> authenticate(String rawToken) {
    if (rawToken == null || !rawToken.startsWith(TOKEN_PREFIX)) {
      return Optional.empty();
    }
    Instant now = Instant.now();
    return tokenRepo.findByTokenHash(sha256(rawToken))
        .filter(t -> t.isUsable(now))
        .flatMap(t -> userRepo.findById(t.getUserId())
            .filter(u -> u.isActive() && !u.isLocked() && !u.isMustChangePassword())
            .map(u -> new DicomWebTokenGrant(
                t.getId(), u.getId(), roleNames(u), t.getStudyUid(),
                splitSeries(t.getSeriesUids()), t.getLastUsedAt())))
        .filter(g -> g.roles().stream().anyMatch(ALLOWED_ROLES::contains));
  }

  /** Updates last-used time and writes a de-duplicated audit trail of what the token touched. */
  @Transactional
  public void recordUse(DicomWebTokenGrant grant, String method, String path, String ip, String userAgent) {
    Instant now = Instant.now();
    if (grant.lastUsedAt() == null || grant.lastUsedAt().isBefore(now.minus(LAST_USED_RESOLUTION))) {
      tokenRepo.touch(grant.tokenId(), now);
    }

    String studyUid = DicomWebTokenGrant.studyUidOf(path);
    if ("POST".equals(method)) {
      auditService.log("DICOMWEB_TOKEN_STORE", "SUCCESS", grant.userId(),
          "study", studyUid, ip, userAgent);
      return;
    }
    String key = grant.tokenId() + "|" + (studyUid == null ? "search" : studyUid);
    Instant cutoff = now.minus(ACCESS_AUDIT_WINDOW);
    boolean[] due = {false};
    recentAccessAudits.compute(key, (k, previous) -> {
      if (previous != null && previous.isAfter(cutoff)) {
        return previous;
      }
      due[0] = true;
      return now;
    });
    if (!due[0]) {
      return;
    }
    if (studyUid != null) {
      auditService.log("DICOMWEB_TOKEN_STUDY_ACCESS", "SUCCESS", grant.userId(),
          "study", studyUid, ip, userAgent);
    } else {
      auditService.log("DICOMWEB_TOKEN_SEARCH", "SUCCESS", grant.userId(),
          "dicomweb_token", grant.tokenId().toString(), ip, userAgent);
    }
  }

  public void recordDenied(DicomWebTokenGrant grant, String method, String path, String ip, String userAgent) {
    log.warn("DICOMweb token {} denied {} {}", grant.tokenId(), method, path);
    auditService.log("DICOMWEB_TOKEN_DENIED", "FAILURE", grant.userId(),
        "dicomweb_token", grant.tokenId().toString(), ip, userAgent);
  }

  // ── Housekeeping ─────────────────────────────────────────────────────────────

  @Scheduled(cron = "0 17 * * * *")
  @Transactional
  public void purgeExpired() {
    Instant now = Instant.now();
    int removed = tokenRepo.deleteExpiredBefore(now.minus(EXPIRED_RETENTION));
    recentAccessAudits.values().removeIf(t -> t.isBefore(now.minus(ACCESS_AUDIT_WINDOW)));
    if (removed > 0) {
      log.info("Purged {} expired DICOMweb tokens", removed);
    }
  }

  private static Set<String> splitSeries(String csv) {
    return csv == null || csv.isBlank() ? Set.of() : Set.of(csv.split(","));
  }

  private static List<String> roleNames(User user) {
    return user.getRoles().stream().map(Role::getName).toList();
  }

  static String sha256(String value) {
    try {
      byte[] digest = MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
      return HexFormat.of().formatHex(digest);
    } catch (NoSuchAlgorithmException e) {
      throw new IllegalStateException("SHA-256 not available", e);
    }
  }
}
