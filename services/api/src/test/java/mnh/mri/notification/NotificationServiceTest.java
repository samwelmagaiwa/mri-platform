package mnh.mri.notification;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.BDDMockito.given;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import mnh.mri.auth.entity.Role;
import mnh.mri.auth.entity.User;
import mnh.mri.auth.repository.UserRepository;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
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

    User user = withRole(enabledUser("radiologist@mnh.go.tz"), "RADIOLOGIST");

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

    User user = withRole(enabledUser("optout@mnh.go.tz"), "RADIOLOGIST");

    NotificationPreference pref = new NotificationPreference();
    pref.setEmailOnStatArrived(false);

    given(userRepo.findAll()).willReturn(List.of(user));
    given(prefRepo.findById(user.getId())).willReturn(Optional.of(pref));

    service.notifyStatArrived(study);

    verify(mailSender, never()).send(any(SimpleMailMessage.class));
  }

  @Test
  void notifyStatArrived_goesOnlyToRadiologyStaffAndAdministrators() {
    given(userRepo.findAll()).willReturn(List.of(
        withRole(enabledUser("radiologist@example.test"), "RADIOLOGIST"),
        withRole(enabledUser("hod@example.test"), "RADIOLOGY_HOD"),
        withRole(enabledUser("admin@example.test"), "ADMIN"),
        withRole(enabledUser("technician@example.test"), "TECHNICIAN"),
        withRole(enabledUser("doctor@example.test"), "CLINICIAN"),
        enabledUser("no-role@example.test")));

    service.notifyStatArrived(new NotificationService.StatStudyNotice("P-4", "John Doe", "MR", "ACC-4"));

    var sent = ArgumentCaptor.forClass(SimpleMailMessage.class);
    verify(mailSender, times(3)).send(sent.capture());
    assertThat(sent.getAllValues()).extracting(m -> m.getTo()[0])
        .containsExactly("radiologist@example.test", "hod@example.test", "admin@example.test");
  }

  private static User withRole(User user, String role) {
    user.getRoles().add(new Role(role));
    return user;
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
