package mnh.mri.burn;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import mnh.mri.burn.device.BurnCancelledException;
import mnh.mri.burn.device.BurnException;
import mnh.mri.burn.device.CancellationToken;
import mnh.mri.download.OrthancExportClient;
import mnh.mri.download.OrthancExportClient.ArchiveReader;
import mnh.mri.download.OrthancExportClient.StudyStatistics;
import mnh.mri.report.ReportService;
import mnh.mri.report.ReportService.SignedReportPdf;
import mnh.mri.report.pdf.PdfReportService;
import mnh.mri.study.entity.Study;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class DiscImageBuilderTest {

  @TempDir Path tmp;
  private OrthancExportClient orthanc;
  private ReportService reports;
  private Study study;
  private final UUID reportId = UUID.randomUUID();

  @BeforeEach
  void setUp() {
    orthanc = mock(OrthancExportClient.class);
    reports = mock(ReportService.class);
    study = new Study();
    study.setId(UUID.randomUUID());
    study.setOrthancId("o-1");
    study.setAccessionNumber("A836344");
    study.setPatientName("BENEDICT^MATHIAS");
    study.setPatientId("MRN-1");
    study.setModality("CT");
    study.setStudyDate(LocalDate.of(2026, 9, 8));
    when(orthanc.studyStatistics("o-1")).thenReturn(new StudyStatistics(2, 10_000));
    when(reports.signedReportPdf(eq(study.getId()), any()))
        .thenReturn(Optional.of(new SignedReportPdf(reportId, "%PDF-1.4 report".getBytes(StandardCharsets.US_ASCII))));
  }

  private DiscImageBuilder builder(Path viewerDir) {
    BurnerProperties props = new BurnerProperties(BurnerProperties.Mode.SIMULATED, List.of(), tmp, viewerDir,
        "xorriso", Duration.ofMinutes(1), Duration.ofMinutes(1), null, new BurnerProperties.Simulated(0, 0, ""));
    return new DiscImageBuilder(orthanc, reports, mock(PdfReportService.class), props, mnh.mri.settings.SystemSettings.defaults());
  }

  private void pacsReturns(Map<String, byte[]> entries) throws IOException {
    ByteArrayOutputStream bytes = new ByteArrayOutputStream();
    try (ZipOutputStream zip = new ZipOutputStream(bytes)) {
      for (var e : entries.entrySet()) {
        zip.putNextEntry(new ZipEntry(e.getKey()));
        zip.write(e.getValue());
        zip.closeEntry();
      }
    }
    doAnswer(inv -> {
      ((ArchiveReader) inv.getArgument(2)).read(new ByteArrayInputStream(bytes.toByteArray()));
      return null;
    }).when(orthanc).readStudyArchive(eq("o-1"), eq(true), any());
  }

  @Test
  void laysOutDicomdirImagesAndReadme() throws IOException {
    pacsReturns(Map.of("DICOMDIR", new byte[1000], "IMAGES/IM0", new byte[5000], "IMAGES/IM1", new byte[4000]));
    List<Double> progress = new ArrayList<>();

    DiscImageBuilder.DiscTree tree = builder(null).build(study, tmp.resolve("disc"), progress::add,
        new CancellationToken());

    assertThat(tree.root().resolve("IMAGES/IM1")).hasSize(4000);
    assertThat(tree.fileCount()).isEqualTo(5);   // + REPORT.PDF + README.TXT
    assertThat(tree.reportId()).isEqualTo(reportId);
    assertThat(tree.root().resolve("REPORT.PDF")).hasContent("%PDF-1.4 report");
    assertThat(tree.volumeId()).isEqualTo("MNH_A836344");
    assertThat(tree.footprintBytes()).isGreaterThan(tree.contentBytes());
    String readme = Files.readString(tree.root().resolve("README.TXT"), StandardCharsets.UTF_8);
    assertThat(readme).contains("BENEDICT MATHIAS").contains("08 Sep 2026").contains("DICOMDIR")
        .contains("REPORT.PDF  The signed radiology report").contains("CONFIDENTIAL");
    assertThat(progress).isSorted().last().isEqualTo(1.0);
    assertThat(progress).allMatch(p -> p <= 1.0);
  }

  @Test
  void unsignedReportIsLeftOffAndTheReadmeSaysSo() throws IOException {
    when(reports.signedReportPdf(eq(study.getId()), any())).thenReturn(Optional.empty());
    pacsReturns(Map.of("DICOMDIR", new byte[10]));

    DiscImageBuilder.DiscTree tree = builder(null).build(study, tmp.resolve("disc"), f -> { },
        new CancellationToken());

    assertThat(tree.reportIncluded()).isFalse();
    assertThat(tree.root().resolve("REPORT.PDF")).doesNotExist();
    assertThat(Files.readString(tree.root().resolve("README.TXT"))).contains("was not signed");
  }

  @Test
  void copiesTheConfiguredViewerOntoTheDisc() throws IOException {
    Path viewer = Files.createDirectories(tmp.resolve("viewer/VIEWER"));
    Files.writeString(viewer.resolve("VIEWER.EXE"), "exe");
    pacsReturns(Map.of("DICOMDIR", new byte[10]));

    DiscImageBuilder.DiscTree tree = builder(tmp.resolve("viewer")).build(study, tmp.resolve("disc"), f -> { },
        new CancellationToken());

    assertThat(tree.root().resolve("VIEWER/VIEWER.EXE")).exists();
    assertThat(Files.readString(tree.root().resolve("README.TXT"))).contains("viewer included on this disc");
  }

  @Test
  void refusesAnArchiveWithoutDicomdir() throws IOException {
    pacsReturns(Map.of("IMAGES/IM0", new byte[10]));
    assertThatThrownBy(() -> builder(null).build(study, tmp.resolve("disc"), f -> { }, new CancellationToken()))
        .isInstanceOf(BurnException.class).hasMessageContaining("DICOMDIR");
  }

  @Test
  void refusesZipSlipEntries() throws IOException {
    pacsReturns(Map.of("../../etc/evil", new byte[1]));
    assertThatThrownBy(() -> builder(null).build(study, tmp.resolve("disc"), f -> { }, new CancellationToken()))
        .isInstanceOf(BurnException.class).hasMessageContaining("invalid path");
    assertThat(tmp.getParent().resolve("etc/evil")).doesNotExist();
  }

  @Test
  void stopsWhenCancelled() throws IOException {
    pacsReturns(Map.of("DICOMDIR", new byte[10]));
    CancellationToken token = new CancellationToken();
    token.cancel();
    assertThatThrownBy(() -> builder(null).build(study, tmp.resolve("disc"), f -> { }, token))
        .isInstanceOf(BurnCancelledException.class);
  }

  @Test
  void volumeIdIsIsoSafeAndHasNoPatientName() {
    study.setAccessionNumber("acc-2026/11 #7 with a very long suffix indeed");
    String id = DiscImageBuilder.volumeId(study);
    assertThat(id).matches("[A-Z0-9_]{1,32}").startsWith("MNH_ACC_2026_11").doesNotContain("BENEDICT");

    study.setAccessionNumber(null);
    assertThat(DiscImageBuilder.volumeId(study)).isEqualTo("MNH_2026_09_08");
  }
}
