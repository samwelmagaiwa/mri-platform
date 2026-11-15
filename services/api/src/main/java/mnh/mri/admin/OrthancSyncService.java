package mnh.mri.admin;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import mnh.mri.admin.dto.OrthancStudyPreviewDto;
import mnh.mri.admin.dto.SyncResultDto;
import mnh.mri.study.StudyService;
import mnh.mri.study.dto.StudyCreateDto;
import mnh.mri.study.repository.StudyRepository;
import mnh.mri.webhook.OrthancClient;
import mnh.mri.webhook.OrthancClient.OrthancStudyInfo;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.web.client.RestTemplateBuilder;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestTemplate;

/**
 * Pulls studies from Orthanc and registers any that are missing from the platform DB.
 * Supports full sync and selective sync by patient name search.
 */
@Service
public class OrthancSyncService {

  private static final Logger log = LoggerFactory.getLogger(OrthancSyncService.class);

  private final RestTemplate restTemplate;
  private final String orthancBaseUrl;
  private final OrthancClient orthancClient;
  private final StudyService studyService;
  private final StudyRepository studyRepo;

  public OrthancSyncService(
      RestTemplateBuilder builder,
      @Value("${orthanc.base-url:http://orthanc:8042}") String orthancBaseUrl,
      @Value("${orthanc.username:orthanc}") String username,
      @Value("${orthanc.password:}") String password,
      OrthancClient orthancClient,
      StudyService studyService,
      StudyRepository studyRepo) {
    this.orthancBaseUrl = orthancBaseUrl;
    this.orthancClient = orthancClient;
    this.studyService = studyService;
    this.studyRepo = studyRepo;
    this.restTemplate = builder
        .basicAuthentication(username, password)
        .setConnectTimeout(java.time.Duration.ofSeconds(10))
        .setReadTimeout(java.time.Duration.ofSeconds(30))
        .build();
  }

  // ── Search ────────────────────────────────────────────────────────────────

  /**
   * Searches Orthanc for studies matching the given patient name (wildcard).
   * Returns a preview list with an alreadyImported flag for each study.
   */
  @SuppressWarnings("unchecked")
  public List<OrthancStudyPreviewDto> search(String patientName) {
    // Orthanc tools/find accepts wildcard * for partial matching
    String query = (patientName == null || patientName.isBlank()) ? "*" : "*" + patientName.trim() + "*";

    String body = String.format(
        "{\"Level\":\"Study\",\"Query\":{\"PatientName\":\"%s\"},\"Expand\":true}",
        query.replace("\"", "\\\""));

    HttpHeaders headers = new HttpHeaders();
    headers.setContentType(MediaType.APPLICATION_JSON);
    HttpEntity<String> request = new HttpEntity<>(body, headers);

    try {
      ResponseEntity<List<Map<String, Object>>> response = restTemplate.exchange(
          orthancBaseUrl + "/tools/find",
          HttpMethod.POST,
          request,
          new ParameterizedTypeReference<List<Map<String, Object>>>() {});

      List<Map<String, Object>> studies = response.getBody();
      if (studies == null) return List.of();

      List<OrthancStudyPreviewDto> previews = new ArrayList<>();
      for (Map<String, Object> study : studies) {
        String orthancId = (String) study.get("ID");
        Map<String, Object> mainTags = (Map<String, Object>) study.get("MainDicomTags");
        Map<String, Object> patientTags = (Map<String, Object>) study.get("PatientMainDicomTags");

        String pName    = patientTags != null ? (String) patientTags.get("PatientName") : null;
        String pId      = patientTags != null ? (String) patientTags.get("PatientID") : null;
        String date     = mainTags != null ? (String) mainTags.get("StudyDate") : null;
        String desc     = mainTags != null ? (String) mainTags.get("StudyDescription") : null;
        String modality = extractModalityFromStudyMap(study);

        boolean imported = studyRepo.existsByOrthancId(orthancId);
        previews.add(new OrthancStudyPreviewDto(orthancId, pName, pId, date, desc, modality, imported));
      }
      return previews;

    } catch (Exception e) {
      log.error("Orthanc search failed: {}", e.getMessage());
      throw new RuntimeException("Cannot search Orthanc PACS: " + e.getMessage(), e);
    }
  }

  // ── Sync all ──────────────────────────────────────────────────────────────

  public SyncResultDto syncAll() {
    String[] ids = fetchAllOrthancStudyIds();
    log.info("PACS sync started: {} studies found in Orthanc", ids.length);
    return syncIds(List.of(ids));
  }

  // ── Selective sync ────────────────────────────────────────────────────────

  public SyncResultDto syncSelected(List<String> orthancIds) {
    log.info("PACS selective sync: {} studies requested", orthancIds.size());
    return syncIds(orthancIds);
  }

  // ── Shared sync logic ─────────────────────────────────────────────────────

  private SyncResultDto syncIds(List<String> orthancIds) {
    int registered = 0, skipped = 0, failed = 0;
    List<String> errors = new ArrayList<>();

    for (String orthancId : orthancIds) {
      if (studyRepo.existsByOrthancId(orthancId)) {
        skipped++;
        continue;
      }
      try {
        OrthancStudyInfo info = orthancClient.fetchStudy(orthancId);
        StudyCreateDto dto = info != null
            ? new StudyCreateDto(orthancId, info.patientId(), info.patientName(),
                info.studyDate(), info.description(), info.accessionNumber(), info.modality())
            : new StudyCreateDto(orthancId, null, null, null, null, null, null);

        short seriesCount = (short) (info != null ? info.seriesCount() : 0);
        int imageCount = info != null ? info.imageCount() : 0;
        mnh.mri.study.entity.StudyStatus initialStatus = (info != null && info.studyInstanceUid() != null)
            ? mnh.mri.study.entity.StudyStatus.RECEIVED
            : mnh.mri.study.entity.StudyStatus.PROCESSING;

        studyService.createStudy(dto, info != null ? info.studyInstanceUid() : null, seriesCount, imageCount, initialStatus);
        registered++;
        log.info("PACS sync: registered orthancId={}", orthancId);

      } catch (org.springframework.web.server.ResponseStatusException ex) {
        if (ex.getStatusCode().value() == 409) {
          // If study already exists, self-heal metadata
          try {
            studyService.enrichStudyFromOrthanc(orthancId);
          } catch (Exception ignored) {}
          skipped++;
        } else {
          failed++;
          errors.add(orthancId + ": " + ex.getReason());
        }
      } catch (Exception ex) {
        failed++;
        errors.add(orthancId + ": " + ex.getMessage());
        log.warn("PACS sync: failed orthancId={} — {}", orthancId, ex.getMessage());
      }
    }

    log.info("PACS sync complete: registered={} skipped={} failed={}", registered, skipped, failed);
    return new SyncResultDto(registered, skipped, failed, errors);
  }

  // ── Helpers ───────────────────────────────────────────────────────────────

  private String[] fetchAllOrthancStudyIds() {
    try {
      ResponseEntity<String[]> response =
          restTemplate.getForEntity(orthancBaseUrl + "/studies", String[].class);
      return response.getBody() != null ? response.getBody() : new String[0];
    } catch (Exception e) {
      log.error("Could not fetch study list from Orthanc: {}", e.getMessage());
      throw new RuntimeException("Cannot reach Orthanc PACS: " + e.getMessage(), e);
    }
  }

  @SuppressWarnings("unchecked")
  private String extractModalityFromStudyMap(Map<String, Object> study) {
    try {
      var series = (List<?>) study.get("Series");
      if (series != null && !series.isEmpty()) {
        // Series is a list of IDs when not expanded; fall back gracefully
        return null;
      }
    } catch (Exception ignored) {}
    return null;
  }
}
