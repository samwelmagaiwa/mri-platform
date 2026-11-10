package mnh.mri.study;

import jakarta.persistence.criteria.Predicate;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import mnh.mri.clinician.repository.ClinicianPatientAccessRepository;
import mnh.mri.fhir.FhirPatientDto;
import mnh.mri.fhir.FhirService;
import mnh.mri.series.repository.SeriesRepository;
import mnh.mri.study.dto.StudyCreateDto;
import mnh.mri.study.dto.StudyDetailDto;
import mnh.mri.study.dto.StudySummaryDto;
import mnh.mri.study.entity.Study;
import mnh.mri.study.entity.StudyStatus;
import mnh.mri.study.repository.StudyRepository;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class StudyService {

  private final StudyRepository studyRepo;
  private final SeriesRepository seriesRepo;
  private final ClinicianPatientAccessRepository clinicianAccessRepo;
  private final FhirService fhirService;

  @Value("${fhir.cache-ttl-minutes:60}")
  private long fhirCacheTtlMinutes;

  public StudyService(
      StudyRepository studyRepo,
      SeriesRepository seriesRepo,
      ClinicianPatientAccessRepository clinicianAccessRepo,
      FhirService fhirService) {
    this.studyRepo = studyRepo;
    this.seriesRepo = seriesRepo;
    this.clinicianAccessRepo = clinicianAccessRepo;
    this.fhirService = fhirService;
  }

  @Transactional(readOnly = true)
  public Page<StudySummaryDto> getWorklist(
      String status, String modality, String q,
      UUID requestingUserId, boolean clinicianOnly,
      Pageable pageable) {

    List<String> allowedPatientIds = null;
    if (clinicianOnly && requestingUserId != null) {
      allowedPatientIds = clinicianAccessRepo.findByClinicianId(requestingUserId)
          .stream()
          .map(a -> a.getPatientId())
          .toList();
      if (allowedPatientIds.isEmpty()) {
        return Page.empty(pageable);
      }
    }

    final List<String> patientIdFilter = allowedPatientIds;
    return studyRepo.findAll(buildSpec(status, modality, q, patientIdFilter), pageable)
        .map(StudySummaryDto::from);
  }

  @Transactional
  public StudyDetailDto getStudy(UUID id) {
    Study study =
        studyRepo
            .findById(id)
            .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Study not found"));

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

    return StudyDetailDto.from(study, seriesRepo.findByStudyIdOrderBySeriesNumberAsc(id), fhirPatient);
  }

  @Transactional
  public StudySummaryDto createStudy(StudyCreateDto dto) {
    return createStudy(dto, null);
  }

  @Transactional
  public StudySummaryDto createStudy(StudyCreateDto dto, String studyInstanceUid) {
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
    study.setStatus(StudyStatus.RECEIVED);
    return StudySummaryDto.from(studyRepo.save(study));
  }

  private Specification<Study> buildSpec(
      String status, String modality, String q, List<String> patientIdFilter) {
    return (root, query, cb) -> {
      List<Predicate> predicates = new ArrayList<>();

      if (status != null && !status.isBlank()) {
        List<StudyStatus> statuses =
            Arrays.stream(status.split(","))
                .map(s -> StudyStatus.valueOf(s.trim().toUpperCase()))
                .toList();
        predicates.add(root.get("status").in(statuses));
      }

      if (modality != null && !modality.isBlank()) {
        predicates.add(cb.equal(cb.upper(root.get("modality")), modality.toUpperCase()));
      }

      if (q != null && !q.isBlank()) {
        String pattern = "%" + q.toLowerCase() + "%";
        predicates.add(
            cb.or(
                cb.like(cb.lower(root.get("patientName")), pattern),
                cb.like(cb.lower(root.get("patientId")), pattern),
                cb.like(cb.lower(root.get("accessionNumber")), pattern)));
      }

      if (patientIdFilter != null) {
        predicates.add(root.get("patientId").in(patientIdFilter));
      }

      return predicates.isEmpty() ? cb.conjunction() : cb.and(predicates.toArray(Predicate[]::new));
    };
  }
}
