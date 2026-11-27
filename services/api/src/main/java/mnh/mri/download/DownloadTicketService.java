package mnh.mri.download;

import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

/**
 * Single-use, 60-second download tickets.
 *
 * <p>Large files (a study's DICOM images, a research dataset) are streamed by the
 * browser's own download manager, which cannot send the JWT header. The caller is
 * authorised when the ticket is issued (an authenticated API call); the browser then
 * opens {@code /api/v1/downloads/{ticket}} and the ticket alone admits that one download.
 *
 * <p>Tickets live in memory: the API runs as a single instance, and a ticket lost on
 * restart only means clicking the download button again.
 */
@Service
public class DownloadTicketService {

  static final Duration TICKET_LIFETIME = Duration.ofSeconds(60);

  private final SecureRandom random = new SecureRandom();
  private final Map<String, Entry> tickets = new ConcurrentHashMap<>();

  /** A pending download: what to send and on whose behalf (for the audit log). */
  public record DownloadTicket(
      UUID userId,
      String filename,
      String contentType,
      String auditAction,
      String resourceType,
      String resourceId,
      DownloadSource source) {}

  private record Entry(DownloadTicket ticket, Instant expiresAt) {}

  /** Issues a ticket; returns the opaque value to put in the download URL. */
  public String issue(DownloadTicket ticket) {
    byte[] bytes = new byte[24];
    random.nextBytes(bytes);
    String id = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    tickets.put(id, new Entry(ticket, Instant.now().plus(TICKET_LIFETIME)));
    return id;
  }

  /** Removes and returns the ticket if it exists and has not expired (single use). */
  public Optional<DownloadTicket> redeem(String id) {
    Entry entry = id == null ? null : tickets.remove(id);
    if (entry == null || entry.expiresAt().isBefore(Instant.now())) {
      return Optional.empty();
    }
    return Optional.of(entry.ticket());
  }

  @Scheduled(fixedDelay = 60_000)
  void purgeExpired() {
    Instant now = Instant.now();
    tickets.values().removeIf(e -> e.expiresAt().isBefore(now));
  }
}
