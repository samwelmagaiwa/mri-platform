package mnh.mri.share;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.UUID;
import mnh.mri.audit.AuditService;
import mnh.mri.auth.repository.UserRepository;
import mnh.mri.study.repository.StudyRepository;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class StudyShareLinkService {

  private static final SecureRandom RNG = new SecureRandom();
  private static final int TOKEN_BYTES = 32;
  private static final long LINK_HOURS = 72;

  private final StudyShareLinkRepository shareRepo;
  private final StudyRepository studyRepo;
  private final UserRepository userRepo;
  private final AuditService auditService;

  public StudyShareLinkService(StudyShareLinkRepository shareRepo, StudyRepository studyRepo,
      UserRepository userRepo, AuditService auditService) {
    this.shareRepo = shareRepo;
    this.studyRepo = studyRepo;
    this.userRepo = userRepo;
    this.auditService = auditService;
  }

  @Transactional
  public ShareLinkDto create(UUID studyId, UUID requestingUserId) {
    var study = studyRepo.findById(studyId)
        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Study not found"));

    byte[] raw = new byte[TOKEN_BYTES];
    RNG.nextBytes(raw);
    String token = Base64.getUrlEncoder().withoutPadding().encodeToString(raw);
    String hash = sha256Hex(token);

    StudyShareLink link = new StudyShareLink();
    link.setStudy(study);
    link.setTokenHash(hash);
    link.setExpiresAt(Instant.now().plus(LINK_HOURS, ChronoUnit.HOURS));
    userRepo.findById(requestingUserId).ifPresent(link::setCreatedBy);
    shareRepo.save(link);

    auditService.log("SHARE_LINK_CREATED", "SUCCESS", requestingUserId,
        "STUDY", studyId.toString(), null, null);

    return new ShareLinkDto(link.getId(), studyId, token, link.getExpiresAt(), null);
  }

  @Transactional(readOnly = true)
  public List<ShareLinkDto> listByStudy(UUID studyId) {
    return shareRepo.findByStudyIdOrderByCreatedAtDesc(studyId)
        .stream()
        .map(l -> new ShareLinkDto(l.getId(), studyId, null, l.getExpiresAt(), l.getRevokedAt()))
        .toList();
  }

  @Transactional
  public void revoke(UUID linkId, UUID requestingUserId) {
    StudyShareLink link = shareRepo.findById(linkId)
        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Share link not found"));
    link.setRevokedAt(Instant.now());
    shareRepo.save(link);
    auditService.log("SHARE_LINK_REVOKED", "SUCCESS", requestingUserId,
        "STUDY", link.getStudy().getId().toString(), null, null);
  }

  @Transactional(readOnly = true)
  public StudyShareLink validateToken(String rawToken) {
    String hash = sha256Hex(rawToken);
    StudyShareLink link = shareRepo.findByTokenHash(hash)
        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Share link not found"));
    if (!link.isActive()) {
      throw new ResponseStatusException(HttpStatus.GONE, "Share link expired or revoked");
    }
    return link;
  }

  /**
   * Opens a share link for a signed-in user: the study it points to. An unknown token is a 404 and an expired or
   * revoked one a 410 (see {@link #validateToken}). The link grants nothing by itself: the study is then read through
   * the normal, authorised study API, so this only saves the recipient from having to find it.
   */
  @Transactional
  public UUID resolve(String rawToken, UUID openedBy) {
    UUID studyId = validateToken(rawToken).getStudy().getId();
    auditService.log("SHARE_LINK_OPENED", "SUCCESS", openedBy, "STUDY", studyId.toString(), null, null);
    return studyId;
  }

  private static String sha256Hex(String input) {
    try {
      MessageDigest md = MessageDigest.getInstance("SHA-256");
      byte[] hash = md.digest(input.getBytes(StandardCharsets.UTF_8));
      return HexFormat.of().formatHex(hash);
    } catch (NoSuchAlgorithmException e) {
      throw new IllegalStateException(e);
    }
  }

  public record ShareLinkDto(UUID id, UUID studyId, String token, Instant expiresAt, Instant revokedAt) {}
}
