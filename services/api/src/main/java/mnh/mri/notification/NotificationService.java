package mnh.mri.notification;

import java.util.List;
import java.util.Set;
import java.util.UUID;
import mnh.mri.auth.entity.User;
import mnh.mri.auth.repository.UserRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Service;

@Service
public class NotificationService {

  private static final Logger log = LoggerFactory.getLogger(NotificationService.class);
  private static final Set<String> STAT_RECIPIENT_ROLES = Set.of("ADMIN", "RADIOLOGIST", "RADIOLOGY_HOD");

  private final JavaMailSender mailSender;
  private final UserRepository userRepo;
  private final NotificationPreferenceRepository prefRepo;

  @Value("${spring.mail.username:noreply@mnh.go.tz}")
  private String fromAddress;

  @Value("${app.base-url:http://localhost:4200}")
  private String baseUrl;

  public NotificationService(JavaMailSender mailSender, UserRepository userRepo,
      NotificationPreferenceRepository prefRepo) {
    this.mailSender = mailSender;
    this.userRepo = userRepo;
    this.prefRepo = prefRepo;
  }

  /*
   * The notices below carry plain values, never entities: the @Async methods run on another thread, and entities
   * belong to the caller's Hibernate session, which is not thread safe. Callers send them after their commit.
   */

  /** What the STAT e-mail says about the study. */
  public record StatStudyNotice(String patientId, String patientName, String modality, String accessionNumber) {}

  /** What the signed-report e-mail says; {@code radiologist} is the author's username. */
  public record ReportSignedNotice(UUID studyId, String patientId, String patientName, String radiologist) {}

  /**
   * Notify radiologists (head of radiology included) and administrators when a STAT study arrives, unless they have
   * turned the e-mail off. It names the patient, so no other role receives it.
   */
  @Async
  public void notifyStatArrived(StatStudyNotice study) {
    List<User> recipients = userRepo.findAll().stream()
        .filter(u -> u.isActive() && hasAnyRole(u, STAT_RECIPIENT_ROLES) && hasStatNotification(u.getId()))
        .toList();
    for (User u : recipients) {
      if (u.getEmail() == null || u.getEmail().isBlank()) continue;
      trySend(u.getEmail(),
          "STAT Study Arrived — " + patientLabel(study.patientName(), study.patientId()),
          "A STAT priority study has been received.\n\n"
              + "Patient: " + study.patientName() + "\n"
              + "Modality: " + study.modality() + "\n"
              + "Accession: " + study.accessionNumber() + "\n"
              + "View: " + baseUrl + "/worklist\n");
    }
  }

  /** Notify the report author and admins when a report is signed. */
  @Async
  public void notifyReportSigned(ReportSignedNotice report) {
    String subject = "Report Signed — " + patientLabel(report.patientName(), report.patientId());
    String body = "A radiology report has been signed.\n\n"
        + "Patient: " + report.patientName() + "\n"
        + "Radiologist: " + report.radiologist() + "\n"
        + "Download PDF: " + baseUrl + "/studies/" + report.studyId() + "/report/pdf\n";

    List<User> recipients = userRepo.findAll().stream()
        .filter(u -> u.isActive() && hasReportSignedNotification(u.getId()))
        .toList();
    for (User u : recipients) {
      if (u.getEmail() == null || u.getEmail().isBlank()) continue;
      trySend(u.getEmail(), subject, body);
    }
  }

  private static boolean hasAnyRole(User user, Set<String> roles) {
    return user.getRoles().stream().anyMatch(r -> roles.contains(r.getName()));
  }

  private boolean hasStatNotification(UUID userId) {
    return prefRepo.findById(userId).map(NotificationPreference::isEmailOnStatArrived).orElse(true);
  }

  private boolean hasReportSignedNotification(UUID userId) {
    return prefRepo.findById(userId).map(NotificationPreference::isEmailOnReportSigned).orElse(true);
  }

  private void trySend(String to, String subject, String body) {
    try {
      SimpleMailMessage msg = new SimpleMailMessage();
      msg.setFrom(fromAddress);
      msg.setTo(to);
      msg.setSubject(subject);
      msg.setText(body);
      mailSender.send(msg);
      log.debug("Email sent to {}: {}", to, subject);
    } catch (Exception e) {
      log.warn("Failed to send email to {}: {}", to, e.getMessage());
    }
  }

  private String patientLabel(String patientName, String patientId) {
    return patientName != null ? patientName : patientId;
  }
}
