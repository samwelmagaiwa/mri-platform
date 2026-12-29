package mnh.mri.his.report;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import mnh.mri.audit.AuditService;
import mnh.mri.clinician.repository.ClinicianPatientAccessRepository;
import mnh.mri.his.report.HisReportDto.State;
import mnh.mri.study.access.StudyAccessPolicy;
import mnh.mri.study.repository.StudyRepository;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.server.ResponseStatusException;

class HisReportControllerTest {

    private static final UUID USER = UUID.randomUUID();
    private static final LocalDateTime WHEN = LocalDateTime.of(2026, 12, 1, 10, 0);

    private final HisReportSource source = mock(HisReportSource.class);
    private final ClinicianPatientAccessRepository grants = mock(ClinicianPatientAccessRepository.class);
    private final AuditService audit = mock(AuditService.class);

    @AfterEach
    void signOut() {
        SecurityContextHolder.clearContext();
    }

    private static void signInAs(String role) {
        SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(
            USER, null, List.of(new SimpleGrantedAuthority("ROLE_" + role))));
    }

    private HisReportController controller(Optional<HisReportSource> from, boolean restrictDoctors) {
        return new HisReportController(
            from, new StudyAccessPolicy(grants, mock(StudyRepository.class), restrictDoctors), audit);
    }

    private HisReportDto ask(HisReportController controller) {
        return controller.getReport("AA-26-000001", "US0001", "20261201", new MockHttpServletRequest());
    }

    private void theHisHas(boolean verified) {
        when(source.find("AA-26-000001", "US0001", LocalDate.of(2026, 12, 1))).thenReturn(Optional.of(new HisReport(
            "T00-00-01", "Findings", "Impression", "Dr One", WHEN,
            verified ? "Dr Two" : null, verified ? WHEN : null)));
    }

    @Test
    void saysSoWhenNoReportServiceIsConnected() {
        signInAs("RADIOLOGIST");

        var answer = ask(controller(Optional.empty(), false));

        assertThat(answer.state()).isEqualTo(State.NOT_CONNECTED);
        assertThat(answer.report()).isNull();
        verifyNoInteractions(audit);
    }

    @Test
    void handsOutTheReportAndRecordsWhoReadIt() {
        signInAs("RADIOLOGIST");
        theHisHas(false);

        var answer = ask(controller(Optional.of(source), false));

        assertThat(answer.state()).isEqualTo(State.AVAILABLE);
        assertThat(answer.report().findings()).isEqualTo("Findings");
        assertThat(answer.report().verified()).isFalse();
        verify(audit).log("HIS_REPORT_VIEWED", "SUCCESS", USER, "his_order", "AA-26-000001", "127.0.0.1", null);
    }

    @Test
    void aDoctorDoesNotGetAReportThatIsNotSignedOff() {
        signInAs("CLINICIAN");
        theHisHas(false);

        var answer = ask(controller(Optional.of(source), false));

        assertThat(answer.state()).isEqualTo(State.NOT_VERIFIED);
        assertThat(answer.report()).isNull();
        verifyNoInteractions(audit);
    }

    @Test
    void aDoctorGetsASignedReport() {
        signInAs("CLINICIAN");
        theHisHas(true);

        assertThat(ask(controller(Optional.of(source), false)).state()).isEqualTo(State.AVAILABLE);
    }

    @Test
    void aRestrictedDoctorLearnsNothingAboutAnotherPatient() {
        signInAs("CLINICIAN");
        theHisHas(true);
        when(grants.findByClinicianIdAndPatientId(any(), any())).thenReturn(Optional.empty());

        var answer = ask(controller(Optional.of(source), true));

        assertThat(answer.state()).isEqualTo(State.NOT_FOUND);
        assertThat(answer.report()).isNull();
        verifyNoInteractions(audit);
    }

    @Test
    void noReportAndNoAnswerAreToldApart() {
        signInAs("ADMIN");
        var controller = controller(Optional.of(source), false);

        when(source.find(any(), any(), any())).thenReturn(Optional.empty());
        assertThat(ask(controller).state()).isEqualTo(State.NOT_FOUND);

        when(source.find(any(), any(), any())).thenThrow(new IllegalStateException("HIS down"));
        assertThat(ask(controller).state()).isEqualTo(State.UNREACHABLE);
    }

    @Test
    void refusesIdentifiersThatCouldChangeTheAddressAsked() {
        signInAs("ADMIN");
        var controller = controller(Optional.of(source), false);
        var request = new MockHttpServletRequest();

        for (String bad : List.of("../secret", "a/b", "a?x=1", "a b", "", "x".repeat(41))) {
            assertThatThrownBy(() -> controller.getReport(bad, null, null, request))
                .as("order number %s", bad).isInstanceOf(ResponseStatusException.class);
            assertThatThrownBy(() -> controller.getReport("AA-1", bad, null, request))
                .as("test code %s", bad).isInstanceOf(ResponseStatusException.class);
        }
        assertThatThrownBy(() -> controller.getReport("AA-1", null, "2026-12-01", request))
            .isInstanceOf(ResponseStatusException.class);
        assertThatThrownBy(() -> controller.getReport("AA-1", null, "20261341", request))
            .isInstanceOf(ResponseStatusException.class);
        verifyNoInteractions(source);
    }
}
