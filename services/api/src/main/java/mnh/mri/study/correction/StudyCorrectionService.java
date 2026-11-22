package mnh.mri.study.correction;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import mnh.mri.audit.AuditService;
import mnh.mri.mwl.DicomIdentifiers;
import mnh.mri.report.entity.ReportStatus;
import mnh.mri.report.repository.ReportRepository;
import mnh.mri.series.entity.Series;
import mnh.mri.series.repository.SeriesRepository;
import mnh.mri.study.StudyIngestionService;
import mnh.mri.study.StudyService;
import mnh.mri.study.correction.StudyCorrection.Action;
import mnh.mri.study.correction.dto.CorrectionDtos.CorrectPatientRequest;
import mnh.mri.study.correction.dto.CorrectionDtos.CorrectionDto;
import mnh.mri.study.correction.dto.CorrectionDtos.CorrectionResult;
import mnh.mri.study.entity.Study;
import mnh.mri.study.entity.StudyStatus;
import mnh.mri.study.repository.StudyRepository;
import mnh.mri.webhook.OrthancClient;
import mnh.mri.webhook.OrthancClient.OrthancChange;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClientException;
import org.springframework.web.server.ResponseStatusException;

/**
 * Changes to the identity of stored images: correct the patient on a study, merge two
 * studies, split series into a new study. DICOM UIDs are kept so reports, viewer links and
 * DICOMweb references stay valid. Every attempt (success or failure) is recorded with the
 * values before and after, and audited.
 *
 * <p>Refused while a report is signed (the evidence behind a signed report must not change
 * silently — correct in the HIS and issue an addendum) and while AI analysis is running on
 * the study (the AI service reads it by its Orthanc ID). Corrections are rare, so they are
 * serialised ({@code synchronized}) to rule out two changes to the same images interleaving.
 */
@Service
public class StudyCorrectionService {

  private static final Logger log = LoggerFactory.getLogger(StudyCorrectionService.class);

  private final StudyRepository studyRepo;
  private final SeriesRepository seriesRepo;
  private final ReportRepository reportRepo;
  private final StudyService studyService;
  private final StudyIngestionService ingestion;
  private final OrthancClient orthanc;
  private final StudyCorrectionRepository corrections;
  private final AuditService audit;
  private final ObjectMapper json;

  public StudyCorrectionService(StudyRepository studyRepo, SeriesRepository seriesRepo,
      ReportRepository reportRepo, StudyService studyService, StudyIngestionService ingestion,
      OrthancClient orthanc, StudyCorrectionRepository corrections, AuditService audit, ObjectMapper json) {
    this.studyRepo = studyRepo;
    this.seriesRepo = seriesRepo;
    this.reportRepo = reportRepo;
    this.studyService = studyService;
    this.ingestion = ingestion;
    this.orthanc = orthanc;
    this.corrections = corrections;
    this.audit = audit;
    this.json = json;
  }

  // ── Correct patient ──────────────────────────────────────────────────────

  public synchronized CorrectionResult correctPatient(UUID studyId, CorrectPatientRequest req, UUID userId) {
    Study study = requireCorrectable(studyId, "corrected");
    String patientId = req.patientId().trim();
    if (!DicomIdentifiers.isSafeId(patientId, 64)) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Patient ID may only contain printable characters (no backslash)");
    }
    String name;
    try {
      name = DicomIdentifiers.personName(req.familyName(), req.givenName());
    } catch (IllegalArgumentException e) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, e.getMessage());
    }
    Map<String, String> replace = new LinkedHashMap<>();
    replace.put("PatientID", patientId);
    replace.put("PatientName", name);
    if (req.birthDate() != null) replace.put("PatientBirthDate", req.birthDate().toString().replace("-", ""));
    if (req.sex() != null) replace.put("PatientSex", req.sex());

    Map<String, Object> before = Map.of("PatientID", nz(study.getPatientId()), "PatientName", nz(study.getPatientName()));
    String oldOrthancId = study.getOrthancId();
    OrthancChange change;
    try {
      change = orthanc.modifyStudyPatient(oldOrthancId, replace);
    } catch (RestClientException e) {
      record(study.getId(), null, Action.CORRECT_PATIENT, false, before, replace, req.reason(), oldOrthancId, null,
          e.getMessage(), userId);
      throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "The PACS could not apply the correction: " + e.getMessage());
    }
    if (change.failedInstances() > 0) {
      String msg = change.failedInstances() + " image(s) could not be rewritten — the study is partly corrected "
          + "(new PACS study " + change.studyId() + "). Check it in the PACS before using it.";
      record(study.getId(), null, Action.CORRECT_PATIENT, false, before, replace, req.reason(), oldOrthancId,
          change.studyId(), msg, userId);
      log.error("Patient correction of study {} partly failed: {}", studyId, msg);
      throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, msg);
    }

    // The Orthanc ID changes with the PatientID: re-point the record before the
    // stable-study webhook for the rewritten study arrives (≈60 s later).
    study.setOrthancId(change.studyId());
    study.setPatientId(patientId);
    study.setPatientName(name);
    studyRepo.save(study);
    refresh(study);

    record(study.getId(), null, Action.CORRECT_PATIENT, true, before, replace, req.reason(), oldOrthancId,
        change.studyId(), null, userId);
    audit.log("STUDY_PATIENT_CORRECTED", "SUCCESS", userId, "study", studyId.toString(), null, null);
    log.info("Study {} patient corrected (Orthanc {} -> {})", studyId, oldOrthancId, change.studyId());
    return new CorrectionResult(study.getId(), null, change.studyId(), "Patient corrected on all images");
  }

  // ── Merge ────────────────────────────────────────────────────────────────

  /** Moves every series of {@code sourceId} into {@code targetId}; the source record is retired. */
  public synchronized CorrectionResult merge(UUID targetId, UUID sourceId, String reason, UUID userId) {
    if (targetId.equals(sourceId)) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "A study cannot be merged into itself");
    }
    Study target = requireCorrectable(targetId, "merged into");
    Study source = requireCorrectable(sourceId, "merged");
    if (reportRepo.findByStudyId(sourceId).isPresent()) {
      throw new ResponseStatusException(HttpStatus.CONFLICT,
          "The study being merged away has a report — move or delete that report first");
    }

    List<String> seriesIds;
    try {
      seriesIds = orthanc.studySeriesIds(source.getOrthancId());
    } catch (RestClientException e) {
      throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "PACS not reachable: " + e.getMessage());
    }
    if (seriesIds.isEmpty()) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, "The study being merged has no images in the PACS");
    }
    Map<String, Object> before = Map.of(
        "targetPatientId", nz(target.getPatientId()), "sourcePatientId", nz(source.getPatientId()),
        "sourceStudyInstanceUid", nz(source.getStudyInstanceUid()), "seriesMoved", seriesIds.size());

    OrthancChange change;
    try {
      change = orthanc.mergeIntoStudy(target.getOrthancId(), seriesIds);
    } catch (RestClientException e) {
      record(targetId, sourceId, Action.MERGE, false, before, Map.of(), reason, source.getOrthancId(),
          target.getOrthancId(), e.getMessage(), userId);
      throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "The PACS could not merge the studies: " + e.getMessage());
    }
    boolean ok = change.failedInstances() == 0;
    String error = ok ? null : change.failedInstances() + " image(s) were not moved — both studies need checking in the PACS";

    if (ok) {
      source.setDeletedAt(Instant.now());          // nothing left in the PACS for this record
      studyRepo.save(source);
    }
    refresh(target);
    record(targetId, sourceId, Action.MERGE, ok, before,
        Map.of("targetOrthancId", target.getOrthancId(), "sourceRetired", ok), reason,
        source.getOrthancId(), target.getOrthancId(), error, userId);
    audit.log("STUDY_MERGED", ok ? "SUCCESS" : "FAILURE", userId, "study", targetId + "<-" + sourceId, null, null);
    if (!ok) {
      throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, error);
    }
    return new CorrectionResult(targetId, sourceId, target.getOrthancId(), seriesIds.size() + " series merged");
  }

  // ── Split ────────────────────────────────────────────────────────────────

  /** Moves the given series of a study into a new study, registered immediately. */
  public synchronized CorrectionResult split(UUID studyId, List<UUID> seriesIds, String reason, UUID userId) {
    Study study = requireCorrectable(studyId, "split");
    List<Series> all = seriesRepo.findByStudyId(studyId);
    List<Series> chosen = all.stream().filter(s -> seriesIds.contains(s.getId())).toList();
    if (chosen.size() != seriesIds.size()) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Some series do not belong to this study");
    }
    if (chosen.size() == all.size()) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
          "Choose only some series — moving every series is a patient correction, not a split");
    }
    List<String> orthancSeries = chosen.stream().map(Series::getOrthancId).toList();
    Map<String, Object> before = Map.of("studyInstanceUid", nz(study.getStudyInstanceUid()), "seriesMoved", orthancSeries);

    OrthancChange change;
    try {
      change = orthanc.splitStudy(study.getOrthancId(), orthancSeries);
    } catch (RestClientException e) {
      record(studyId, null, Action.SPLIT, false, before, Map.of(), reason, study.getOrthancId(), null,
          e.getMessage(), userId);
      throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "The PACS could not split the study: " + e.getMessage());
    }
    // Register the new study now rather than waiting for the stable-study webhook.
    var created = ingestion.ingest(change.studyId());
    UUID newStudyId = created.study() != null ? created.study().id()
        : studyRepo.findByOrthancId(change.studyId()).map(Study::getId).orElse(null);
    refresh(study);

    boolean ok = change.failedInstances() == 0;
    String error = ok ? null : change.failedInstances() + " image(s) were not moved — check both studies in the PACS";
    record(studyId, newStudyId, Action.SPLIT, ok, before, Map.of("newOrthancStudyId", change.studyId()), reason,
        study.getOrthancId(), change.studyId(), error, userId);
    audit.log("STUDY_SPLIT", ok ? "SUCCESS" : "FAILURE", userId, "study", studyId.toString(), null, null);
    if (!ok) {
      throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, error);
    }
    return new CorrectionResult(studyId, newStudyId, change.studyId(), chosen.size() + " series moved to a new study");
  }

  public List<CorrectionDto> history(UUID studyId) {
    return corrections.findHistory(studyId).stream().map(CorrectionDto::from).toList();
  }

  // ── Helpers ──────────────────────────────────────────────────────────────

  private Study requireCorrectable(UUID studyId, String verb) {
    Study study = studyRepo.findById(studyId)
        .filter(s -> s.getDeletedAt() == null)
        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Study not found"));
    if (study.getOrthancId() == null) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, "Study has no images in the PACS");
    }
    if (study.getStatus() == StudyStatus.ANALYSIS_PENDING) {
      throw new ResponseStatusException(HttpStatus.CONFLICT,
          "AI analysis is running on this study — wait for it to finish before it is " + verb);
    }
    reportRepo.findByStudyId(studyId).filter(r -> r.getStatus() == ReportStatus.SIGNED).ifPresent(r -> {
      throw new ResponseStatusException(HttpStatus.CONFLICT,
          "This study has a signed report and cannot be " + verb + " here. Correct the order in the HIS "
              + "and have the radiologist issue an addendum.");
    });
    return study;
  }

  /** Re-reads counts/tags from the PACS and rebuilds the series rows. */
  private void refresh(Study study) {
    try {
      studyService.enrichStudyFromOrthanc(study.getOrthancId());
      studyRepo.findById(study.getId()).ifPresent(studyService::syncSeries);
    } catch (RuntimeException e) {
      log.warn("Refresh after correction of study {} failed (will heal on next view): {}", study.getId(), e.getMessage());
    }
  }

  private void record(UUID studyId, UUID related, Action action, boolean ok, Map<String, ?> before,
      Map<String, ?> after, String reason, String oldId, String newId, String error, UUID userId) {
    StudyCorrection c = new StudyCorrection();
    c.setStudyId(studyId);
    c.setRelatedStudyId(related);
    c.setAction(action);
    c.setOutcome(ok ? "SUCCESS" : "FAILED");
    c.setBeforeValues(toJson(before));
    c.setAfterValues(toJson(after));
    c.setReason(reason.trim());
    c.setOrthancOldId(oldId);
    c.setOrthancNewId(newId);
    c.setErrorMessage(error);
    c.setPerformedBy(userId);
    corrections.save(c);
  }

  private String toJson(Map<String, ?> m) {
    try {
      return json.writeValueAsString(m);
    } catch (JsonProcessingException e) {
      return "{}";
    }
  }

  private static String nz(String s) {
    return s == null ? "" : s;
  }
}
