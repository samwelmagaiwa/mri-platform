package mnh.mri.burn;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.FileAlreadyExistsException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;
import java.util.function.DoubleConsumer;
import java.util.function.LongConsumer;
import java.util.stream.LongStream;
import java.util.stream.Stream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import mnh.mri.burn.device.BurnException;
import mnh.mri.burn.device.CancellationToken;
import mnh.mri.download.OrthancExportClient;
import mnh.mri.report.ReportService;
import mnh.mri.report.ReportService.SignedReportPdf;
import mnh.mri.report.pdf.PdfReportService;
import mnh.mri.settings.SettingKey;
import mnh.mri.settings.SystemSettings;
import mnh.mri.study.entity.Study;
import org.springframework.stereotype.Component;

/**
 * Lays out a patient disc in a staging folder: the study's DICOMDIR media export (the
 * same Orthanc archive as "Download for USB/CD (ZIP)"), unpacked, the signed radiology report as
 * REPORT.PDF (the same PDF as "Download report PDF"), README.TXT and, when configured, a
 * portable DICOM viewer.
 */
@Component
public class DiscImageBuilder {

  /** File name of the report on the disc (ISO 9660 level 1: upper-case 8.3). */
  public static final String REPORT_FILE = "REPORT.PDF";

  /**
   * Laid-out disc ready to burn.
   *
   * @param reportId the signed report written as {@link #REPORT_FILE}, or null when there is none
   */
  public record DiscTree(Path root, String volumeId, long contentBytes, int fileCount, long footprintBytes,
      UUID reportId) {

    public boolean reportIncluded() {
      return reportId != null;
    }
  }

  private static final int BUFFER = 256 * 1024;
  private static final DateTimeFormatter DATE = DateTimeFormatter.ofPattern("dd MMM yyyy", Locale.ENGLISH);

  private final OrthancExportClient orthanc;
  private final ReportService reports;
  private final PdfReportService pdf;
  private final BurnerProperties props;
  /** Hospital name on the disc (System Settings, read live). */
  private final SystemSettings settings;

  public DiscImageBuilder(OrthancExportClient orthanc, ReportService reports, PdfReportService pdf,
      BurnerProperties props, SystemSettings settings) {
    this.orthanc = orthanc;
    this.reports = reports;
    this.pdf = pdf;
    this.props = props;
    this.settings = settings;
  }

  /** @param progress 0..1 of this stage, measured against the study size the PACS reports */
  public DiscTree build(Study study, Path root, DoubleConsumer progress, CancellationToken token)
      throws IOException {
    Files.createDirectories(root);
    long expectedBytes = orthanc.studyStatistics(study.getOrthancId()).uncompressedBytes();
    long[] unpacked = {0};
    orthanc.readStudyArchive(study.getOrthancId(), true, zip -> unpack(zip, root, bytes -> {
      unpacked[0] += bytes;
      progress.accept(expectedBytes <= 0 ? 0 : Math.min(0.95, (double) unpacked[0] / expectedBytes));
    }, token));
    if (!Files.isRegularFile(root.resolve("DICOMDIR"))) {
      throw new BurnException("The PACS did not return a DICOMDIR for this study, so the disc would not "
          + "open in DICOM viewers. Check the study in the PACS and try again.");
    }
    token.throwIfCancelled();
    UUID reportId = writeReport(study, root);
    boolean viewerIncluded = copyViewer(root, token) > 0;
    Files.writeString(root.resolve("README.TXT"),
        readme(study, LocalDate.now(ZoneId.systemDefault()), reportId != null, viewerIncluded),
        StandardCharsets.UTF_8);
    progress.accept(1);
    return measure(root, volumeId(study), reportId);
  }

  /** Writes the signed report as REPORT.PDF; returns its id, or null when it is not signed. */
  private UUID writeReport(Study study, Path root) throws IOException {
    Optional<SignedReportPdf> report = reports.signedReportPdf(study.getId(), pdf);
    if (report.isEmpty()) {
      return null;
    }
    Files.write(root.resolve(REPORT_FILE), report.get().pdf());
    return report.get().reportId();
  }

  /** Space and file count of a laid-out tree. */
  static DiscTree measure(Path root, String volumeId, UUID reportId) throws IOException {
    long[] sizes;
    try (Stream<Path> walk = Files.walk(root)) {
      sizes = walk.filter(Files::isRegularFile).mapToLong(DiscImageBuilder::size).toArray();
    }
    return new DiscTree(root, volumeId, LongStream.of(sizes).sum(), sizes.length, DiscCapacity.footprint(sizes),
        reportId);
  }

  /** Unpacks a ZIP below {@code root}, refusing entries that would escape it (zip-slip). */
  static void unpack(InputStream in, Path root, LongConsumer written, CancellationToken token)
      throws IOException {
    Path base = root.toAbsolutePath().normalize();
    ZipInputStream zip = new ZipInputStream(in);
    byte[] buf = new byte[BUFFER];
    ZipEntry entry;
    while ((entry = zip.getNextEntry()) != null) {
      token.throwIfCancelled();
      Path target = base.resolve(entry.getName()).normalize();
      if (!target.startsWith(base) || target.equals(base)) {
        throw new BurnException("The PACS archive contains an invalid path; the disc was not prepared.");
      }
      if (entry.isDirectory()) {
        Files.createDirectories(target);
        continue;
      }
      Files.createDirectories(target.getParent());
      try (OutputStream out = Files.newOutputStream(target)) {
        int n;
        while ((n = zip.read(buf)) > 0) {
          out.write(buf, 0, n);
          written.accept(n);
          token.throwIfCancelled();
        }
      }
    }
  }

  /**
   * ISO 9660 volume label: {@code MNH_} plus the accession number (or study date),
   * upper-case d-characters only, at most 32 characters. Contains no patient name.
   */
  static String volumeId(Study study) {
    String ref = study.getAccessionNumber();
    if (ref == null || ref.isBlank()) {
      ref = study.getStudyDate() != null ? study.getStudyDate().toString() : "STUDY";
    }
    String id = "MNH_" + ref.toUpperCase(Locale.ROOT).replaceAll("[^A-Z0-9_]", "_");
    return id.length() > 32 ? id.substring(0, 32) : id;
  }

  String readme(Study study, LocalDate burnDate, boolean report, boolean viewer) {
    return String.join("\r\n",
        settings.text(SettingKey.HOSPITAL_NAME),
        "Patient imaging disc",
        "====================",
        "",
        "Patient name:  " + nvl(study.getPatientName()).replace('^', ' ').trim(),
        "Patient ID:    " + nvl(study.getPatientId()),
        "Study date:    " + (study.getStudyDate() != null ? DATE.format(study.getStudyDate()) : "-"),
        "Modality:      " + nvl(study.getModality()),
        "Description:   " + nvl(study.getDescription()),
        "Accession no.: " + nvl(study.getAccessionNumber()),
        "Disc created:  " + DATE.format(burnDate),
        "",
        "CONTENTS",
        "--------",
        report
            ? "REPORT.PDF  The signed radiology report. Opens with any PDF reader."
            : "The radiology report was not signed when this disc was made; it is issued separately.",
        "DICOMDIR    Index of the images (DICOM standard); the images are in the IMAGES folder.",
        "",
        "HOW TO VIEW THE IMAGES",
        "----------------------",
        "This disc follows the DICOM standard for medical media (DICOMDIR). Give it to your",
        "doctor or radiology department; their PACS or DICOM viewer can open it directly.",
        "",
        viewer
            ? "On a Windows PC you can also use the viewer included on this disc (see its folder)."
            : "On your own computer, install any free DICOM viewer and open the file DICOMDIR",
        viewer
            ? "Otherwise, open the file DICOMDIR with any DICOM viewer."
            : "on this disc.",
        "",
        "CONFIDENTIAL: this disc contains personal medical information. Keep it safe.",
        "");
  }

  /** Copies the configured viewer to the disc root; returns the number of files copied. */
  private int copyViewer(Path root, CancellationToken token) throws IOException {
    Path viewer = props.viewerDir();
    if (viewer == null || !Files.isDirectory(viewer)) {
      return 0;
    }
    int copied = 0;
    try (Stream<Path> walk = Files.walk(viewer)) {
      for (Path source : walk.toList()) {
        token.throwIfCancelled();
        Path target = root.resolve(viewer.relativize(source).toString());
        if (Files.isDirectory(source)) {
          Files.createDirectories(target);
        } else {
          Files.copy(source, target);
          copied++;
        }
      }
      return copied;
    } catch (FileAlreadyExistsException e) {
      throw new BurnException("The disc viewer folder (burner.viewer-dir) contains a file that clashes with "
          + "the study files: " + root.relativize(Path.of(e.getFile())) + ". Move the viewer into a sub-folder.");
    }
  }

  private static long size(Path file) {
    try {
      return Files.size(file);
    } catch (IOException e) {
      throw new UncheckedIOException(e);
    }
  }

  private static String nvl(String s) {
    return s == null || s.isBlank() ? "-" : s;
  }
}
