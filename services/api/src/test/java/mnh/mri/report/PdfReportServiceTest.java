package mnh.mri.report;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.util.List;
import java.util.UUID;
import mnh.mri.report.entity.Addendum;
import mnh.mri.report.entity.Report;
import mnh.mri.report.pdf.PdfReportService;
import mnh.mri.study.entity.Study;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

class PdfReportServiceTest {

  @Test
  void generate_returnsByteArrayWithPdfHeader() throws Exception {
    PdfReportService service = new PdfReportService();
    ReflectionTestUtils.setField(service, "hospitalName", "Muhimbili National Hospital");
    ReflectionTestUtils.setField(service, "hospitalDept", "Radiology");
    ReflectionTestUtils.setField(service, "hospitalAddress", "Dar es Salaam, Tanzania");
    ReflectionTestUtils.setField(service, "baseUrl", "http://localhost:8080");

    Study study = new Study();
    study.setId(UUID.randomUUID());
    study.setPatientName("MWANGI^AMINA");
    study.setPatientId("MRN-001");
    study.setModality("MR");
    study.setStudyDate(java.time.LocalDate.of(2024, 1, 15));

    Report report = new Report();
    report.setId(UUID.randomUUID());
    report.setStudy(study);
    report.setContent("TECHNIQUE: Brain MRI 3T without contrast.\n\nFINDINGS: Normal brain.");
    report.setImpression("No acute intracranial abnormality.");
    mnh.mri.auth.entity.User author = new mnh.mri.auth.entity.User();
    author.setUsername("dr.osei");
    report.setAuthor(author);
    report.setSignedAt(Instant.now());
    report.setPdfVersion(1);

    byte[] pdf = service.generate(report, List.of());

    assertThat(pdf).isNotEmpty();
    // PDF starts with %PDF-
    assertThat(new String(pdf, 0, 5)).isEqualTo("%PDF-");
  }
}
