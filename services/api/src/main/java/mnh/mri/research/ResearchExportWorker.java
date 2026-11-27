package mnh.mri.research;

import java.io.BufferedOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import mnh.mri.audit.AuditService;
import mnh.mri.download.OrthancExportClient;
import mnh.mri.study.entity.Study;
import mnh.mri.study.repository.StudyRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Component;

/**
 * Builds the de-identified dataset for an approved research export.
 *
 * <p>Every instance is passed through Orthanc's anonymiser ({@code POST /instances/{id}/anonymize},
 * DICOM PS3.15 basic profile), which returns the de-identified file without storing it, so
 * nothing is added to the PACS. On top of the profile:
 * <ul>
 *   <li>patients become {@code P001…} and studies {@code S01…} within this export;
 *   <li>Study, Series and Frame-of-Reference UIDs are replaced by stable pseudonymous UIDs
 *       ({@code 2.25.<hash>}), so all instances of a series still belong together and
 *       volumes stay registered, but nothing links back to the hospital's UIDs;
 *   <li>Series Description, Patient Sex and Patient Age are kept (DICOM "retain patient
 *       characteristics" and "retain description" options) because research needs them.
 * </ul>
 * Text burned into the pixels (e.g. on secondary captures) is NOT removed; the README says so.
 */
@Component
public class ResearchExportWorker {

  private static final Logger log = LoggerFactory.getLogger(ResearchExportWorker.class);
  private static final List<String> KEEP_TAGS = List.of("SeriesDescription", "PatientSex", "PatientAge");

  private final ResearchExportRepository repo;
  private final StudyRepository studyRepo;
  private final OrthancExportClient orthanc;
  private final AuditService auditService;
  private final Path exportDir;

  public ResearchExportWorker(
      ResearchExportRepository repo,
      StudyRepository studyRepo,
      OrthancExportClient orthanc,
      AuditService auditService,
      @Value("${research.export-dir:/var/lib/mri/research-exports}") String exportDir) {
    this.repo = repo;
    this.studyRepo = studyRepo;
    this.orthanc = orthanc;
    this.auditService = auditService;
    this.exportDir = Path.of(exportDir);
  }

  public Path exportDir() {
    return exportDir;
  }

  /** A restart interrupts running exports: mark them FAILED so an admin can retry. */
  @EventListener(ApplicationReadyEvent.class)
  public void failInterruptedExports() {
    for (ResearchExportRequest r : repo.findByStatus(ResearchExportRequest.Status.EXPORTING,
        org.springframework.data.domain.Sort.unsorted())) {
      r.setStatus(ResearchExportRequest.Status.FAILED);
      r.setErrorMessage("Interrupted by a server restart. Retry the export.");
      repo.save(r);
      log.warn("Research export {} was interrupted by a restart", r.getId());
    }
  }

  @Async
  public void run(UUID requestId) {
    ResearchExportRequest req = repo.findById(requestId).orElse(null);
    if (req == null || req.getStatus() != ResearchExportRequest.Status.EXPORTING) {
      return;
    }
    Path part = exportDir.resolve(requestId + ".zip.part");
    Path done = exportDir.resolve(requestId + ".zip");
    try {
      Files.createDirectories(exportDir);
      int instances;
      try (OutputStream file = new BufferedOutputStream(Files.newOutputStream(part));
           ZipOutputStream zip = new ZipOutputStream(file, StandardCharsets.UTF_8)) {
        instances = writeDataset(req, zip);
      }
      Files.move(part, done, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);

      req.setStatus(ResearchExportRequest.Status.EXPORTED);
      req.setExportPath(done.toString());
      req.setInstanceCount(instances);
      req.setFileSizeBytes(Files.size(done));
      req.setExportedAt(Instant.now());
      req.setErrorMessage(null);
      repo.save(req);
      auditService.log("RESEARCH_EXPORT_COMPLETED", "SUCCESS", req.getReviewedBy(),
          "research_export", requestId.toString(), null, null);
      log.info("Research export {} written: {} instances, {} bytes", requestId, instances, req.getFileSizeBytes());
    } catch (Exception e) {
      log.error("Research export {} failed", requestId, e);
      try {
        Files.deleteIfExists(part);
      } catch (IOException ignored) {
        // best effort: a stale .part file is overwritten by the next attempt
      }
      req.setStatus(ResearchExportRequest.Status.FAILED);
      req.setErrorMessage(truncate(e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage(), 1000));
      repo.save(req);
      auditService.log("RESEARCH_EXPORT_COMPLETED", "FAILURE", req.getReviewedBy(),
          "research_export", requestId.toString(), null, null);
    }
  }

  /** Writes all instances plus manifest.csv and README.txt; returns the instance count. */
  @SuppressWarnings("unchecked")
  int writeDataset(ResearchExportRequest req, ZipOutputStream zip) throws IOException {
    String salt = req.getId().toString();
    Map<String, String> patientPseudonyms = new LinkedHashMap<>();
    List<String> manifest = new ArrayList<>();
    manifest.add("patient,study,series_folder,modality,series_number,series_description,instances");
    int total = 0;

    UUID[] studyIds = req.getStudyIds();
    for (int s = 0; s < studyIds.length; s++) {
      Study study = studyRepo.findById(studyIds[s])
          .orElseThrow(() -> new IllegalStateException("A requested study no longer exists"));
      if (study.getDeletedAt() != null || study.getOrthancId() == null) {
        throw new IllegalStateException("Study " + study.getAccessionNumber() + " is deleted or not in the PACS");
      }
      String patientKey = study.getPatientId() != null ? study.getPatientId() : study.getId().toString();
      String patient = patientPseudonyms.computeIfAbsent(patientKey,
          k -> String.format("P%03d", patientPseudonyms.size() + 1));
      String studyLabel = String.format("S%02d", s + 1);
      String originalStudyUid = study.getStudyInstanceUid() != null ? study.getStudyInstanceUid() : study.getOrthancId();

      List<Map<String, Object>> seriesList = orthanc.listSeries(study.getOrthancId());
      for (int j = 0; j < seriesList.size(); j++) {
        Map<String, Object> series = seriesList.get(j);
        Map<String, Object> tags = (Map<String, Object>) series.getOrDefault("MainDicomTags", Map.of());
        String modality = str(tags.get("Modality"), "OT");
        String seriesFolder = String.format("SER%02d_%s", j + 1, modality.replaceAll("[^A-Za-z0-9]", ""));
        List<String> instanceIds = (List<String>) series.getOrDefault("Instances", List.of());

        Map<String, Object> replace = new LinkedHashMap<>();
        replace.put("PatientID", "RX-" + salt.substring(0, 8).toUpperCase() + "-" + patient);
        replace.put("PatientName", "RESEARCH^" + patient);
        replace.put("StudyID", studyLabel);
        replace.put("StudyInstanceUID", pseudoUid(salt, originalStudyUid));
        replace.put("SeriesInstanceUID", pseudoUid(salt, str(tags.get("SeriesInstanceUID"), (String) series.get("ID"))));
        Object frameOfReference = orthanc.sharedTags((String) series.get("ID")).get("FrameOfReferenceUID");
        if (frameOfReference instanceof String fr && !fr.isBlank()) {
          replace.put("FrameOfReferenceUID", pseudoUid(salt, fr));
        }
        Map<String, Object> modification = Map.of("Replace", replace, "Keep", KEEP_TAGS, "Force", true);

        String folder = patient + "/" + studyLabel + "/" + seriesFolder + "/";
        for (int k = 0; k < instanceIds.size(); k++) {
          byte[] dicom = orthanc.anonymizeInstance(instanceIds.get(k), modification);
          zip.putNextEntry(new ZipEntry(folder + String.format("IMG%05d.dcm", k + 1)));
          zip.write(dicom);
          zip.closeEntry();
        }
        total += instanceIds.size();
        manifest.add(String.join(",", patient, studyLabel, seriesFolder, modality,
            str(tags.get("SeriesNumber"), ""), csv(str(tags.get("SeriesDescription"), "")),
            Integer.toString(instanceIds.size())));
      }
    }

    putText(zip, "manifest.csv", String.join("\r\n", manifest) + "\r\n");
    putText(zip, "README.txt", readme(req, patientPseudonyms.size(), total));
    return total;
  }

  private String readme(ResearchExportRequest req, int patients, int instances) {
    return String.join("\r\n",
        "De-identified research dataset",
        "==============================",
        "",
        "Title:        " + req.getTitle(),
        "Request id:   " + req.getId(),
        "Approved at:  " + req.getReviewedAt(),
        "Generated at: " + Instant.now(),
        "Contents:     " + patients + " patient(s), " + req.getStudyIds().length + " study(ies), "
            + instances + " DICOM instance(s)",
        "",
        "Purpose:",
        req.getPurpose(),
        "",
        "De-identification",
        "-----------------",
        "* DICOM PS3.15 Annex E basic application confidentiality profile (Orthanc anonymiser).",
        "* Patient names and IDs replaced by P001, P002, ... (unique within this dataset only).",
        "* Study, Series and Frame of Reference UIDs replaced by pseudonymous 2.25.* UIDs;",
        "  instances of a series and registered volumes stay consistent.",
        "* Dates, institution, physician and device identifiers removed or emptied by the profile.",
        "* Retained: Series Description, Patient Sex, Patient Age.",
        "* Private tags removed.",
        "",
        "LIMITATIONS - read before use",
        "* Text burned into the image pixels (secondary captures, scanned documents, some",
        "  screenshots) is NOT removed. Check such series before sharing.",
        "* Faces can be reconstructed from head CT/MRI volumes; apply defacing if required.",
        "",
        "Use only for the approved purpose. Do not attempt to re-identify individuals.",
        "Muhimbili National Hospital - MRI Platform.",
        "");
  }

  /** Stable pseudonymous UID: same input in the same export → same UID; unlinkable across exports. */
  static String pseudoUid(String salt, String original) {
    try {
      byte[] digest = MessageDigest.getInstance("SHA-256")
          .digest((salt + "|" + original).getBytes(StandardCharsets.UTF_8));
      return "2.25." + new BigInteger(1, Arrays.copyOf(digest, 16));
    } catch (NoSuchAlgorithmException e) {
      throw new IllegalStateException(e);
    }
  }

  private static void putText(ZipOutputStream zip, String name, String text) throws IOException {
    zip.putNextEntry(new ZipEntry(name));
    zip.write(text.getBytes(StandardCharsets.UTF_8));
    zip.closeEntry();
  }

  private static String str(Object value, String fallback) {
    return value instanceof String s && !s.isBlank() ? s.trim() : fallback;
  }

  private static String csv(String value) {
    return value.contains(",") || value.contains("\"") ? "\"" + value.replace("\"", "\"\"") + "\"" : value;
  }

  private static String truncate(String s, int max) {
    return s.length() > max ? s.substring(0, max) : s;
  }
}
