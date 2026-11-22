package mnh.mri.critical;

import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.List;
import mnh.mri.critical.entity.CriticalResult;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.stereotype.Component;

/**
 * Sends critical-result emails and reports truthfully whether they went out. Unlike other
 * notifications, a critical result must never be treated as communicated when email is
 * not configured (the platform then uses a no-op mail sender) — the caller records
 * NOT_NOTIFIED and the radiologist is told to phone the clinician.
 *
 * <p>Emails carry the accession number and a link, not the finding: the clinician sees the
 * finding on the acknowledgement page.
 */
@Component
public class CriticalResultNotifier {

  private static final Logger log = LoggerFactory.getLogger(CriticalResultNotifier.class);
  private static final DateTimeFormatter WHEN = DateTimeFormatter.ofPattern("d MMM yyyy, HH:mm");

  /** Result of one notification attempt. */
  public record Outcome(boolean sent, String detail) {}

  private final JavaMailSender mail;
  private final boolean mailConfigured;
  private final String from;
  private final String baseUrl;
  private final ZoneId zone;

  public CriticalResultNotifier(
      JavaMailSender mail,
      @Value("${spring.mail.host:}") String mailHost,
      @Value("${spring.mail.username:noreply@mnh.go.tz}") String from,
      @Value("${app.base-url:http://localhost:4200}") String baseUrl,
      @Value("${mwl.time-zone:Africa/Dar_es_Salaam}") String timeZone) {
    this.mail = mail;
    this.mailConfigured = mailHost != null && !mailHost.isBlank();
    this.from = from;
    this.baseUrl = baseUrl.replaceAll("/+$", "");
    this.zone = ZoneId.of(timeZone);
  }

  public boolean isMailConfigured() {
    return mailConfigured;
  }

  public String ackLink(String token) {
    return baseUrl + "/critical-result/acknowledge?token=" + token;
  }

  public Outcome notifyRecipient(CriticalResult cr, String accession, String token) {
    if (cr.getRecipientEmail() == null || cr.getRecipientEmail().isBlank()) {
      return new Outcome(false, "No email address for " + cr.getRecipientName());
    }
    String body = String.format(
        "A %s imaging result needs your acknowledgement.%n%n"
            + "Accession: %s%nAcknowledge by: %s%n%n"
            + "Open this link to read the finding and acknowledge it (single use):%n%s%n%n"
            + "If you are not the right clinician, contact the radiology department immediately.%n"
            + "— Muhimbili National Hospital, Radiology",
        cr.getSeverity().name().toLowerCase(), nz(accession), WHEN.format(cr.getAckDueAt().atZone(zone)),
        ackLink(token));
    return send(List.of(cr.getRecipientEmail()),
        "[" + cr.getSeverity() + "] Imaging result requires acknowledgement — " + nz(accession), body);
  }

  public Outcome notifyEscalation(CriticalResult cr, String accession, List<String> recipients) {
    String body = String.format(
        "ESCALATION (level %d): a %s imaging result has NOT been acknowledged.%n%n"
            + "Accession: %s%nIntended clinician: %s%s%nWas due: %s%n%n"
            + "Please make sure the clinician is reached and the result is acknowledged in the platform.",
        cr.getEscalationLevel(), cr.getSeverity().name().toLowerCase(), nz(accession), cr.getRecipientName(),
        cr.getRecipientPhone() != null ? " (" + cr.getRecipientPhone() + ")" : "",
        WHEN.format(cr.getAckDueAt().atZone(zone)));
    return send(recipients, "[ESCALATION " + cr.getSeverity() + "] Unacknowledged imaging result — " + nz(accession), body);
  }

  private Outcome send(List<String> to, String subject, String body) {
    if (!mailConfigured) {
      return new Outcome(false, "Email is not configured on the server (MAIL_HOST)");
    }
    List<String> valid = to.stream().filter(a -> a != null && a.contains("@")).toList();
    if (valid.isEmpty()) {
      return new Outcome(false, "No valid email address");
    }
    try {
      SimpleMailMessage m = new SimpleMailMessage();
      m.setFrom(from);
      m.setTo(valid.toArray(String[]::new));
      m.setSubject(subject);
      m.setText(body);
      mail.send(m);
      return new Outcome(true, "Email sent to " + String.join(", ", valid));
    } catch (RuntimeException e) {
      log.error("Critical result email failed: {}", e.getMessage());
      return new Outcome(false, "Email failed: " + e.getMessage());
    }
  }

  private static String nz(String s) {
    return s == null ? "(none)" : s;
  }
}
