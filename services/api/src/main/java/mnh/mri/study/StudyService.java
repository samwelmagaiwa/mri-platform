package mnh.mri.study;

import jakarta.persistence.criteria.Predicate;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import mnh.mri.analysis.repository.AnalysisJobRepository;
import mnh.mri.analysis.repository.SuggestedRegionRepository;
import mnh.mri.assignment.repository.AssignmentRepository;
import mnh.mri.clinician.repository.ClinicianPatientAccessRepository;
import mnh.mri.fhir.FhirPatientDto;
import mnh.mri.fhir.FhirService;
import mnh.mri.report.repository.ReportRepository;
import mnh.mri.series.entity.Series;
import mnh.mri.series.repository.SeriesRepository;
import java.util.Optional;
import mnh.mri.common.AfterCommit;
import mnh.mri.config.PhiMasker;
import mnh.mri.mwl.OrderPriorityResolver;
import mnh.mri.study.dto.StudyCreateDto;
import mnh.mri.study.dto.StudyDetailDto;
import mnh.mri.study.dto.StudySummaryDto;
import mnh.mri.study.entity.Study;
import mnh.mri.study.entity.StudyPriority;
import mnh.mri.study.entity.StudyStatus;
import mnh.mri.notification.NotificationService;
import mnh.mri.worklist.WorklistSseController;
import mnh.mri.study.repository.StudyRepository;
import mnh.mri.webhook.OrthancClient;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class StudyService {

  private static final Logger log = LoggerFactory.getLogger(StudyService.class);

  private final StudyRepository studyRepo;
  private final SeriesRepository seriesRepo;
  private final ClinicianPatientAccessRepository clinicianAccessRepo;
  private final FhirService fhirService;
  private final AnalysisJobRepository analysisJobRepo;
  private final SuggestedRegionRepository suggestedRegionRepo;
  private final AssignmentRepository assignmentRepo;
  private final ReportRepository reportRepo;
  private final OrthancClient orthancClient;
  private final WorklistSseController worklistSse;
  private final NotificationService notificationService;
  private final OrderPriorityResolver orderPriority;
  private final Optional<PhiMasker> phiMasker;

  @Value("${fhir.cache-ttl-minutes:60}")
  private long fhirCacheTtlMinutes;

  public StudyService(
      StudyRepository studyRepo,
      SeriesRepository seriesRepo,
      ClinicianPatientAccessRepository clinicianAccessRepo,
      FhirService fhirService,
      AnalysisJobRepository analysisJobRepo,
      SuggestedRegionRepository suggestedRegionRepo,
      AssignmentRepository assignmentRepo,
      ReportRepository reportRepo,
      OrthancClient orthancClient,
      WorklistSseController worklistSse,
      NotificationService notificationService,
      OrderPriorityResolver orderPriority,
      Optional<PhiMasker> phiMasker) {
    this.studyRepo = studyRepo;
    this.seriesRepo = seriesRepo;
    this.clinicianAccessRepo = clinicianAccessRepo;
    this.fhirService = fhirService;
    this.analysisJobRepo = analysisJobRepo;
    this.suggestedRegionRepo = suggestedRegionRepo;
    this.assignmentRepo = assignmentRepo;
    this.reportRepo = reportRepo;
    this.orthancClient = orthancClient;
    this.worklistSse = worklistSse;
    this.notificationService = notificationService;
    this.orderPriority = orderPriority;
    this.phiMasker = phiMasker;
  }

  @Transactional(readOnly = true)
  public Page<StudySummaryDto> getWorklist(
      String status, String modality, String q, String priority, UUID departmentId,
      String patientId, String fromDate, String toDate,
      UUID requestingUserId, boolean clinicianOnly,
      Pageable pageable) {

    List<String> allowedPatientIds = null;
    if (clinicianOnly) {
      // A doctor sees only the patients assigned to them. A patientId filter can only narrow that list, never widen
      // it, and a doctor without a known user id sees nothing.
      List<String> granted = requestingUserId == null
          ? List.of()
          : clinicianAccessRepo.findByClinicianId(requestingUserId).stream().map(a -> a.getPatientId()).toList();
      allowedPatientIds = patientId != null && !patientId.isBlank()
          ? granted.stream().filter(patientId::equals).toList()
          : granted;
      if (allowedPatientIds.isEmpty()) {
        return Page.empty(pageable);
      }
    } else if (patientId != null && !patientId.isBlank()) {
      allowedPatientIds = List.of(patientId);
    }

    final List<String> patientIdFilter = allowedPatientIds;
    final Instant from = parseDate(fromDate, false);
    final Instant to   = parseDate(toDate,   true);

    // When PHI masking is active, real names are pseudonymised in responses but
    // the DB still holds the real values.  A q-based DB search would always miss.
    // Instead: load all records matching the other predicates, mask them, and
    // filter by q in-memory so the user can search by what they actually see.
    if (q != null && !q.isBlank() && phiMasker.isPresent()) {
      String lq = q.trim().toLowerCase();
      List<StudySummaryDto> allMasked = studyRepo
          .findAll(buildSpec(status, modality, null, priority, departmentId, patientIdFilter, from, to))
          .stream()
          .map(s -> mask(StudySummaryDto.from(s)))
          .filter(s -> maskedMatches(s, lq))
          .toList();

      int offset = (int) pageable.getOffset();
      int end    = Math.min(offset + pageable.getPageSize(), allMasked.size());
      List<StudySummaryDto> slice = offset >= allMasked.size() ? List.of() : allMasked.subList(offset, end);
      return new PageImpl<>(slice, pageable, allMasked.size());
    }

    return studyRepo.findAll(buildSpec(status, modality, q, priority, departmentId, patientIdFilter, from, to), pageable)
        .map(s -> mask(StudySummaryDto.from(s)));
  }

  private static Instant parseDate(String date, boolean endOfDay) {
    if (date == null || date.isBlank()) return null;
    try {
      LocalDate d = LocalDate.parse(date);
      return endOfDay ? d.plusDays(1).atStartOfDay(ZoneOffset.UTC).toInstant()
                      : d.atStartOfDay(ZoneOffset.UTC).toInstant();
    } catch (Exception e) {
      return null;
    }
  }

  private boolean maskedMatches(StudySummaryDto s, String lq) {
    return strContains(s.patientName(), lq)
        || strContains(s.patientId(), lq)
        || strContains(s.description(), lq)
        || strContains(s.modality(), lq);
  }

  private static boolean strContains(String field, String lq) {
    return field != null && field.toLowerCase().contains(lq);
  }

  @Transactional
  public StudySummaryDto markScanStarted(String accessionNumber, String modality) {
    Study study = studyRepo.findByAccessionNumber(accessionNumber)
        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND,
            "Study not found for accession: " + accessionNumber));

    if (!modality.equalsIgnoreCase(study.getModality())) {
      throw new ResponseStatusException(HttpStatus.CONFLICT,
          "Modality mismatch: study is " + study.getModality() + ", scanner sent " + modality);
    }

    if (study.getStatus() != StudyStatus.RECEIVED && study.getStatus() != StudyStatus.ASSIGNED) {
      throw new ResponseStatusException(HttpStatus.CONFLICT,
          "Cannot mark IN_PROGRESS: current status is " + study.getStatus());
    }

    study.setStatus(StudyStatus.IN_PROGRESS);
    StudySummaryDto dto = mask(StudySummaryDto.from(studyRepo.save(study)));
    worklistSse.broadcast(new WorklistSseController.WorklistEvent("worklist-updated", dto));
    log.info("Study {} ({}) flipped to IN_PROGRESS by scanner modality {}",
        study.getId(), accessionNumber, modality);
    return dto;
  }

  @Transactional
  public StudySummaryDto setPriority(UUID studyId, StudyPriority priority) {
    Study study = studyRepo.findById(studyId)
        .orElseThrow(() -> new org.springframework.web.server.ResponseStatusException(
            org.springframework.http.HttpStatus.NOT_FOUND, "Study not found"));
    study.setPriority(priority);
    StudySummaryDto dto = mask(StudySummaryDto.from(studyRepo.save(study)));
    worklistSse.broadcast(new WorklistSseController.WorklistEvent("worklist-updated", dto));
    return dto;
  }

  @Transactional
  public StudySummaryDto softDelete(UUID studyId) {
    Study study = studyRepo.findById(studyId)
        .orElseThrow(() -> new org.springframework.web.server.ResponseStatusException(
            org.springframework.http.HttpStatus.NOT_FOUND, "Study not found"));
    study.setDeletedAt(java.time.Instant.now());
    return mask(StudySummaryDto.from(studyRepo.save(study)));
  }

  @Transactional
  public StudySummaryDto restore(UUID studyId) {
    Study study = studyRepo.findById(studyId)
        .orElseThrow(() -> new org.springframework.web.server.ResponseStatusException(
            org.springframework.http.HttpStatus.NOT_FOUND, "Study not found"));
    study.setDeletedAt(null);
    return mask(StudySummaryDto.from(studyRepo.save(study)));
  }

  @Transactional
  public StudyDetailDto getStudy(UUID id) {
    Study study =
        studyRepo
            .findById(id)
            // A soft-deleted study is in the recycle bin: it must not stay reachable by its id (clients that
            // remembered it, such as a "recently opened" list, would keep showing it). Restoring uses findById.
            .filter(s -> s.getDeletedAt() == null)
            .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Study not found"));

    // Self-healing: If study is missing metadata or DICOM UID, try enriching now
    if (study.getStudyInstanceUid() == null && study.getOrthancId() != null) {
      try {
        enrichStudyFromOrthanc(study.getOrthancId());
        study = studyRepo.findById(id).orElse(study);
      } catch (Exception e) {
        log.warn("On-demand enrichment failed for study id={}: {}", id, e.getMessage());
      }
    }

    FhirPatientDto fhirPatient = null;
    if (fhirService.isConfigured() && study.getPatientId() != null) {
      boolean stale = study.getFhirSyncedAt() == null
          || study.getFhirSyncedAt().isBefore(Instant.now().minusSeconds(fhirCacheTtlMinutes * 60));
      if (stale) {
        fhirPatient = fhirService.fetchPatient(study.getPatientId());
        study.setFhirAvailable(fhirPatient != null);
        study.setFhirSyncedAt(Instant.now());
        studyRepo.save(study);
      } else {
        fhirPatient = fhirService.fetchPatient(study.getPatientId());
      }
    }

    var series = seriesRepo.findByStudyIdOrderBySeriesNumberAsc(id);
    if (series.isEmpty() && study.getOrthancId() != null) {
      // Self-healing: studies registered before series were recorded (or while Orthanc was down)
      syncSeries(study);
      series = seriesRepo.findByStudyIdOrderBySeriesNumberAsc(id);
    }
    return mask(StudyDetailDto.from(study, series, fhirPatient));
  }

  /**
   * Makes the study's series rows match Orthanc: adds new series, updates descriptions and
   * image counts, removes series no longer in the PACS. Keeps existing rows when Orthanc
   * cannot be reached.
   */
  public void syncSeries(Study study) {
    var remote = orthancClient.fetchSeries(study.getOrthancId());
    if (remote.isEmpty()) {
      return;
    }
    var existing = new java.util.HashMap<String, Series>();
    for (Series s : seriesRepo.findByStudyId(study.getId())) {
      existing.put(s.getOrthancId(), s);
    }
    var seen = new java.util.HashSet<String>();
    for (OrthancClient.OrthancSeriesInfo r : remote) {
      if (r.orthancId() == null) continue;
      seen.add(r.orthancId());
      Series s = existing.get(r.orthancId());
      if (s == null) {
        s = new Series();
        s.setStudy(study);
        s.setOrthancId(r.orthancId());
      }
      s.setSeriesNumber(r.seriesNumber() == null ? null
          : (short) Math.max(Short.MIN_VALUE, Math.min(Short.MAX_VALUE, r.seriesNumber())));
      s.setDescription(r.description() == null ? null
          : r.description().substring(0, Math.min(r.description().length(), 255)));
      s.setModality(r.modality() == null ? null
          : r.modality().substring(0, Math.min(r.modality().length(), 20)));
      s.setImageCount((short) Math.min(Short.MAX_VALUE, r.instanceCount()));
      seriesRepo.save(s);
    }
    existing.values().stream()
        .filter(s -> !seen.contains(s.getOrthancId()))
        .forEach(seriesRepo::delete);
  }

  /** True once the study's DICOM identity (StudyInstanceUID) has been read from Orthanc. */
  @Transactional(readOnly = true)
  public boolean isEnriched(String orthancId) {
    return studyRepo.findByOrthancId(orthancId)
        .map(s -> s.getStudyInstanceUid() != null)
        .orElse(false);
  }

  @Transactional
  public StudySummaryDto createStudy(StudyCreateDto dto) {
    return createStudy(dto, null);
  }

  @Transactional
  public StudySummaryDto createStudy(StudyCreateDto dto, String studyInstanceUid) {
    return createStudy(dto, studyInstanceUid, (short) 0, 0, null);
  }

  @Transactional
  public StudySummaryDto createStudy(
      StudyCreateDto dto, String studyInstanceUid, short seriesCount, int imageCount, StudyStatus initialStatus) {
    if (studyRepo.existsByOrthancId(dto.orthancId())) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, "Study already registered");
    }
    Study study = new Study();
    study.setOrthancId(dto.orthancId());
    study.setPatientId(dto.patientId());
    study.setPatientName(dto.patientName());
    study.setStudyDate(dto.studyDate());
    study.setDescription(dto.description());
    study.setAccessionNumber(dto.accessionNumber());
    study.setModality(dto.modality());
    study.setStudyInstanceUid(studyInstanceUid);
    study.setSeriesCount(seriesCount);
    study.setImageCount(imageCount);
    study.setStatus(initialStatus != null ? initialStatus : StudyStatus.RECEIVED);
    study.setPriority(orderPriority.priorityOf(studyInstanceUid, dto.accessionNumber()));
    Study saved = studyRepo.save(study);
    StudySummaryDto result = StudySummaryDto.from(saved);
    // Broadcast SSE event so connected worklist clients refresh
    worklistSse.broadcast(new WorklistSseController.WorklistEvent("worklist-updated", result));
    announceIfStat(saved);
    return result;
  }

  /** E-mails the STAT notice after the commit, once per study however often it is called. */
  private void announceIfStat(Study study) {
    if (study.getPriority() != StudyPriority.STAT
        || studyRepo.claimStatNotification(study.getId(), Instant.now()) == 0) {
      return;
    }
    var notice = new NotificationService.StatStudyNotice(
        study.getPatientId(), study.getPatientName(), study.getModality(), study.getAccessionNumber());
    UUID studyId = study.getId();
    AfterCommit.run(() -> {
      log.info("STAT study id={} arrived; sending the e-mail notice", studyId);
      notificationService.notifyStatArrived(notice);
    });
  }

  @Transactional
  public void enrichStudyFromOrthanc(String orthancId) {
    var studyOpt = studyRepo.findByOrthancId(orthancId);
    if (studyOpt.isEmpty()) return;
    Study study = studyOpt.get();

    OrthancClient.OrthancStudyInfo info = orthancClient.fetchStudy(orthancId);
    if (info == null) {
      log.warn("Enrichment: Could not fetch study info from Orthanc for orthancId={}", orthancId);
      return;
    }
    // Registered before its DICOM identity could be read: only now can it be matched to its order.
    boolean newlyIdentified = study.getStudyInstanceUid() == null && info.studyInstanceUid() != null;

    if (info.patientId() != null) study.setPatientId(info.patientId());
    if (info.patientName() != null) study.setPatientName(info.patientName());
    if (info.studyDate() != null) study.setStudyDate(info.studyDate());
    if (info.description() != null) study.setDescription(info.description());
    if (info.accessionNumber() != null) study.setAccessionNumber(info.accessionNumber());
    if (info.modality() != null) study.setModality(info.modality());
    if (info.studyInstanceUid() != null) study.setStudyInstanceUid(info.studyInstanceUid());
    if (info.seriesCount() > 0) study.setSeriesCount((short) info.seriesCount());
    if (info.imageCount() > 0) study.setImageCount(info.imageCount());

    if (study.getStatus() == StudyStatus.PROCESSING) {
      study.setStatus(StudyStatus.RECEIVED);
    }
    // A priority someone has already raised by hand is left alone.
    boolean takesOrderPriority = newlyIdentified && study.getPriority() == StudyPriority.ROUTINE;
    if (takesOrderPriority) {
      study.setPriority(orderPriority.priorityOf(study.getStudyInstanceUid(), study.getAccessionNumber()));
    }
    studyRepo.save(study);
    if (takesOrderPriority) {
      announceIfStat(study);
    }
    syncSeries(study);
    log.info("Enrichment complete for study id={} orthancId={} patient='{}' instances={}",
        study.getId(), orthancId, study.getPatientName(), study.getImageCount());
  }

  /**
   * Permanently deletes a study and all associated data:
   * 1. Suggested regions (AI annotations)
   * 2. Analysis jobs (AI inference records)
   * 3. Assignments (radiologist assignments)
   * 4. Reports (radiology reports)
   * 5. Series (DICOM series metadata)
   * 6. Study record (platform DB)
   * 7. Orthanc PACS data (all DICOM images)
   *
   * This is an irreversible operation — admin only.
   */
  @Transactional
  public void deleteStudy(UUID studyId) {
    Study study = studyRepo.findById(studyId)
        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Study not found"));

    String orthancId = study.getOrthancId();
    String patientName = study.getPatientName();

    // 1. Delete suggested regions (FK → analysis_jobs)
    int regions = suggestedRegionRepo.deleteByStudyId(studyId);
    // 2. Delete analysis jobs (FK → studies)
    int jobs = analysisJobRepo.deleteByStudyId(studyId);
    // 3. Delete assignments (FK → studies)
    int assignments = assignmentRepo.deleteByStudyId(studyId);
    // 4. Delete reports (FK → studies)
    int reports = reportRepo.deleteByStudyId(studyId);
    // 5. Delete series (FK → studies)
    int series = seriesRepo.deleteByStudyId(studyId);
    // 6. Delete the study record
    studyRepo.delete(study);

    log.info("Deleted study id={} patient='{}' from DB: {} regions, {} jobs, {} assignments, {} reports, {} series",
        studyId, patientName, regions, jobs, assignments, reports, series);

    // 7. Delete from Orthanc PACS (outside transaction — best effort)
    if (orthancId != null && !orthancId.isBlank()) {
      try {
        orthancClient.deleteStudy(orthancId);
        log.info("Deleted study orthancId={} from Orthanc PACS", orthancId);
      } catch (Exception e) {
        log.warn("DB deleted but Orthanc cleanup failed for orthancId={}: {}",
            orthancId, e.getMessage());
        // Don't re-throw — the DB delete is committed; PACS cleanup is best-effort
      }
    }
  }

  private Specification<Study> buildSpec(
      String status, String modality, String q, String priority, UUID departmentId,
      List<String> patientIdFilter, Instant from, Instant to) {
    return (root, query, cb) -> {
      List<Predicate> predicates = new ArrayList<>();

      // Exclude soft-deleted by default
      predicates.add(cb.isNull(root.get("deletedAt")));

      if (status != null && !status.isBlank()) {
        List<StudyStatus> statuses =
            Arrays.stream(status.split(","))
                .map(s -> StudyStatus.valueOf(s.trim().toUpperCase()))
                .toList();
        predicates.add(root.get("status").in(statuses));
      }

      if (modality != null && !modality.isBlank()) {
        List<String> codes = Arrays.stream(modality.split(","))
            .map(String::trim).map(String::toUpperCase).filter(s -> !s.isEmpty()).toList();
        if (codes.size() == 1) {
          predicates.add(cb.equal(cb.upper(root.get("modality")), codes.get(0)));
        } else {
          predicates.add(cb.upper(root.get("modality")).in(codes));
        }
      }

      if (q != null && !q.isBlank()) {
        String pattern = "%" + q.toLowerCase() + "%";
        predicates.add(
            cb.or(
                cb.like(cb.lower(root.get("patientName")), pattern),
                cb.like(cb.lower(root.get("patientId")), pattern),
                cb.like(cb.lower(root.get("accessionNumber")), pattern),
                cb.like(cb.lower(root.get("modality")), pattern),
                cb.like(cb.lower(root.get("description")), pattern)));
      }

      if (priority != null && !priority.isBlank()) {
        List<StudyPriority> priorities =
            Arrays.stream(priority.split(","))
                .map(p -> StudyPriority.valueOf(p.trim().toUpperCase()))
                .toList();
        predicates.add(root.get("priority").in(priorities));
      }

      if (departmentId != null) {
        predicates.add(cb.equal(root.get("departmentId"), departmentId));
      }

      if (patientIdFilter != null) {
        predicates.add(root.get("patientId").in(patientIdFilter));
      }

      if (from != null) {
        predicates.add(cb.greaterThanOrEqualTo(root.get("receivedAt"), from));
      }
      if (to != null) {
        predicates.add(cb.lessThan(root.get("receivedAt"), to));
      }

      return predicates.isEmpty() ? cb.conjunction() : cb.and(predicates.toArray(Predicate[]::new));
    };
  }

  private StudySummaryDto mask(StudySummaryDto dto) {
    return phiMasker.map(m -> dto.masked(m)).orElse(dto);
  }

  private StudyDetailDto mask(StudyDetailDto dto) {
    return phiMasker.map(m -> dto.masked(m)).orElse(dto);
  }
}
