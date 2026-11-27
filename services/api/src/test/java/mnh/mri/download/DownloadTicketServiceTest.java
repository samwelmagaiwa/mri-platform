package mnh.mri.download;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.UUID;
import mnh.mri.study.entity.Study;
import org.junit.jupiter.api.Test;

class DownloadTicketServiceTest {

  private static DownloadTicketService.DownloadTicket ticket() {
    return new DownloadTicketService.DownloadTicket(
        UUID.randomUUID(), "f.zip", "application/zip", "STUDY_DOWNLOADED", "study", "1", out -> {});
  }

  @Test
  void ticketsAreSingleUse() {
    DownloadTicketService service = new DownloadTicketService();
    String id = service.issue(ticket());

    assertThat(service.redeem(id)).isPresent();
    assertThat(service.redeem(id)).isEmpty();
  }

  @Test
  void unknownTicketsAreRejected() {
    DownloadTicketService service = new DownloadTicketService();
    assertThat(service.redeem("nope")).isEmpty();
    assertThat(service.redeem(null)).isEmpty();
  }

  @Test
  void ticketsAreUnguessable() {
    DownloadTicketService service = new DownloadTicketService();
    assertThat(service.issue(ticket())).hasSize(32).isNotEqualTo(service.issue(ticket()));
  }

  @Test
  void studyFileNameNeverContainsPatientName() {
    Study study = new Study();
    study.setId(UUID.fromString("12345678-0000-4000-8000-000000000000"));
    study.setPatientName("MWANGI^AMINA");
    study.setAccessionNumber("ACC/2026 001");

    assertThat(StudyDownloadController.fileName(study, false)).isEqualTo("study-ACC_2026_001.zip");
    assertThat(StudyDownloadController.fileName(study, true)).isEqualTo("study-ACC_2026_001-dicomdir.zip");
    study.setAccessionNumber(null);
    assertThat(StudyDownloadController.fileName(study, false)).isEqualTo("study-12345678.zip");
  }
}
