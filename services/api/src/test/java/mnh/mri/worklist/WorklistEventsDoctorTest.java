package mnh.mri.worklist;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import mnh.mri.clinician.repository.ClinicianPatientAccessRepository;
import mnh.mri.study.access.StudyAccessPolicy;
import mnh.mri.study.repository.StudyRepository;
import org.junit.jupiter.api.Test;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

/** With doctors limited to their patients: the live stream carries every arriving study's patient name and ID, so a doctor must not receive it. */
class WorklistEventsDoctorTest {

  /** Remembers what was sent instead of writing to a connection. */
  private static final class Recording extends SseEmitter {
    final List<String> sent = new ArrayList<>();

    Recording() {
      super(1000L);
    }

    @Override
    public void send(SseEventBuilder builder) throws IOException {
      sent.add(builder.build().stream().map(d -> String.valueOf(d.getData())).reduce("", String::concat));
    }
  }

  private final List<Recording> handedOut = new ArrayList<>();
  private final WorklistSseController controller = new WorklistSseController(
      new StudyAccessPolicy(mock(ClinicianPatientAccessRepository.class), mock(StudyRepository.class), true)) {
    @Override
    SseEmitter newEmitter() {
      Recording r = new Recording();
      handedOut.add(r);
      return r;
    }
  };

  private static Authentication as(String... roles) {
    var authorities = java.util.Arrays.stream(roles).map(r -> new SimpleGrantedAuthority("ROLE_" + r)).toList();
    return new UsernamePasswordAuthenticationToken(UUID.randomUUID(), null, authorities);
  }

  @Test
  void staffReceiveStudyEvents_aDoctorDoesNot() {
    controller.subscribe(as("RADIOLOGIST"));
    controller.subscribe(as("CLINICIAN"));
    controller.subscribe(as("CLINICIAN", "TECHNICIAN"));

    controller.broadcast(new WorklistSseController.WorklistEvent("worklist-updated", "PATIENT-NAME-IN-PAYLOAD"));

    assertThat(handedOut.get(0).sent).as("radiologist").anyMatch(s -> s.contains("PATIENT-NAME-IN-PAYLOAD"));
    assertThat(handedOut.get(1).sent).as("doctor").isEmpty();
    assertThat(handedOut.get(2).sent).as("doctor who is also technician").anyMatch(s -> s.contains("PATIENT-NAME-IN-PAYLOAD"));
  }

  @Test
  void aDoctorDoesNotReceiveScannerHealthEither() {
    controller.subscribe(as("CLINICIAN"));
    controller.broadcastScannerHealth(List.of());
    assertThat(handedOut.get(0).sent).isEmpty();
  }

  @Test
  void aDoctorStaysConnected_theHeartbeatStillReachesThem() {
    controller.subscribe(as("CLINICIAN"));
    controller.heartbeat();
    assertThat(handedOut.get(0).sent).hasSize(1);
  }

  @Test
  void byDefaultADoctorReceivesTheStreamLikeAnyoneElse() {
    var open = new WorklistSseController(
        new StudyAccessPolicy(mock(ClinicianPatientAccessRepository.class), mock(StudyRepository.class), false)) {
      @Override
      SseEmitter newEmitter() {
        Recording r = new Recording();
        handedOut.add(r);
        return r;
      }
    };
    open.subscribe(as("CLINICIAN"));

    open.broadcast(new WorklistSseController.WorklistEvent("worklist-updated", "PAYLOAD"));

    assertThat(handedOut.get(0).sent).anyMatch(s -> s.contains("PAYLOAD"));
  }
}
