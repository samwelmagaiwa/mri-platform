package mnh.mri.notification;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.BDDMockito.given;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import mnh.mri.auth.entity.User;
import mnh.mri.auth.repository.UserRepository;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.test.util.ReflectionTestUtils;

@ExtendWith(MockitoExtension.class)
class NotificationServiceTest {

  @Mock JavaMailSender mailSender;
  @Mock NotificationPreferenceRepository prefRepo;
  @Mock UserRepository userRepo;

  @InjectMocks NotificationService service;

  private User enabledUser(String email) {
    User u = new User();
    u.setId(UUID.randomUUID());
    u.setEmail(email);
    u.setActive(true);
    return u;
  }

  @Test
  void notifyStatArrived_sendsEmailWhenUserHasPreference() {
    ReflectionTestUtils.setField(service, "fromAddress", "noreply@mnh.go.tz");
    ReflectionTestUtils.setField(service, "baseUrl", "http://localhost");

    var study = new NotificationService.StatStudyNotice("P-1", "John Doe", "MR", "ACC-1");

    User user = enabledUser("radiologist@mnh.go.tz");

    NotificationPreference pref = new NotificationPreference();
    pref.setEmailOnStatArrived(true);

    given(userRepo.findAll()).willReturn(List.of(user));
    given(prefRepo.findById(user.getId())).willReturn(Optional.of(pref));

    service.notifyStatArrived(study);

    verify(mailSender).send(any(SimpleMailMessage.class));
  }

  @Test
  void notifyStatArrived_skipsWhenUserOptedOut() {
    ReflectionTestUtils.setField(service, "fromAddress", "noreply@mnh.go.tz");
    ReflectionTestUtils.setField(service, "baseUrl", "http://localhost");

    var study = new NotificationService.StatStudyNotice("P-2", null, "MR", null);

    User user = enabledUser("optout@mnh.go.tz");

    NotificationPreference pref = new NotificationPreference();
    pref.setEmailOnStatArrived(false);

    given(userRepo.findAll()).willReturn(List.of(user));
    given(prefRepo.findById(user.getId())).willReturn(Optional.of(pref));

    service.notifyStatArrived(study);

    verify(mailSender, never()).send(any(SimpleMailMessage.class));
  }

  @Test
  void notifyReportSigned_sendsEmailToRecipients() {
    ReflectionTestUtils.setField(service, "fromAddress", "noreply@mnh.go.tz");
    ReflectionTestUtils.setField(service, "baseUrl", "http://localhost");

    var report = new NotificationService.ReportSignedNotice(UUID.randomUUID(), "P-3", "Jane Smith", "dr.osei");

    User user = enabledUser("clinician@mnh.go.tz");

    NotificationPreference pref = new NotificationPreference();
    pref.setEmailOnReportSigned(true);

    given(userRepo.findAll()).willReturn(List.of(user));
    given(prefRepo.findById(user.getId())).willReturn(Optional.of(pref));

    service.notifyReportSigned(report);

    verify(mailSender).send(any(SimpleMailMessage.class));
  }
}
