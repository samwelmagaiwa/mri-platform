package mnh.mri.notification;

import java.util.List;
import mnh.mri.auth.entity.User;
import mnh.mri.auth.repository.UserRepository;
import mnh.mri.report.entity.Report;
import mnh.mri.study.entity.Study;
import mnh.mri.study.entity.StudyPriority;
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

  /** Notify all RADIOLOGIST and ADMIN users when a STAT study arrives. */
  @Async
  public void notifyStatArrived(Study study) {
    List<User> recipients = userRepo.findAll().stream()
        .filter(u -> u.isEnabled() && hasStatNotification(u.getId()))
        .toList();
    for (User u : recipients) {
      if (u.getEmail() == null || u.getEmail().isBlank()) continue;
      trySend(u.getEmail(),
          "STAT Study Arrived — " + patientLabel(study),
          "A STAT priority study has been received.\n\n"
              + "Patient: " + study.getPatientName() + "\n"
              + "Modality: " + study.getModality() + "\n"
              + "Accession: " + study.getAccessionNumber() + "\n"
              + "View: " + baseUrl + "/worklist\n");
    }
  }

  /** Notify the report author and admins when a report is signed. */
  @Async
  public void notifyReportSigned(Report report) {
    Study study = report.getStudy();
    String subject = "Report Signed — " + patientLabel(study);
    String body = "A radiology report has been signed.\n\n"
        + "Patient: " + study.getPatientName() + "\n"
        + "Radiologist: " + fullName(report.getAuthor()) + "\n"
        + "Download PDF: " + baseUrl + "/studies/" + study.getId() + "/report/pdf\n";

    List<User> recipients = userRepo.findAll().stream()
        .filter(u -> u.isEnabled() && hasReportSignedNotification(u.getId()))
        .toList();
    for (User u : recipients) {
      if (u.getEmail() == null || u.getEmail().isBlank()) continue;
      trySend(u.getEmail(), subject, body);
    }
  }

  private boolean hasStatNotification(java.util.UUID userId) {
    return prefRepo.findById(userId).map(NotificationPreference::isEmailOnStatArrived).orElse(true);
  }

  private boolean hasReportSignedNotification(java.util.UUID userId) {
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

  private String patientLabel(Study s) {
    return s.getPatientName() != null ? s.getPatientName() : s.getPatientId();
  }

  private String fullName(User u) {
    return u.getFirstName() + " " + u.getLastName();
  }
}
