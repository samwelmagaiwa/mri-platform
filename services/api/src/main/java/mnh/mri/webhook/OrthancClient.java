package mnh.mri.webhook;

import jakarta.annotation.PreDestroy;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import org.apache.hc.client5.http.config.ConnectionConfig;
import org.apache.hc.client5.http.config.RequestConfig;
import org.apache.hc.client5.http.impl.classic.CloseableHttpClient;
import org.apache.hc.client5.http.impl.classic.HttpClients;
import org.apache.hc.client5.http.impl.io.PoolingHttpClientConnectionManager;
import org.apache.hc.client5.http.impl.io.PoolingHttpClientConnectionManagerBuilder;
import org.apache.hc.core5.util.TimeValue;
import org.apache.hc.core5.util.Timeout;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.restclient.RestTemplateBuilder;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.ResponseEntity;
import org.springframework.http.client.HttpComponentsClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestTemplate;

/**
 * HTTP client for the Orthanc REST API.
 * Used to enrich study records with DICOM metadata after a webhook event.
 */
@Component
public class OrthancClient {

  private static final Logger log = LoggerFactory.getLogger(OrthancClient.class);

  /**
   * Consecutive failures on worklist-critical paths (listWorklistIds / createWorklist /
   * deleteWorklist). When this reaches CIRCUIT_THRESHOLD the circuit opens and further
   * calls fail fast to protect Orthanc during an outage. The first success resets it.
   */
  private final AtomicInteger failStreak = new AtomicInteger(0);
  private static final int CIRCUIT_THRESHOLD = 5;

  private final RestTemplate restTemplate;
  private final RestTemplate heavyRestTemplate; // 90 s response timeout — for uploads & DICOM transfers
  private final CloseableHttpClient httpClient;
  private final CloseableHttpClient heavyHttpClient;
  private final String orthancBaseUrl;

  public OrthancClient(
      RestTemplateBuilder builder,
      @Value("${orthanc.base-url:http://orthanc:8042}") String orthancBaseUrl,
      @Value("${orthanc.username:orthanc}") String username,
      @Value("${orthanc.password:}") String password) {
    this.orthancBaseUrl = orthancBaseUrl;

    // ── Apache HttpClient5 connection pool (normal — 30 s) ───────────────
    PoolingHttpClientConnectionManager cm = PoolingHttpClientConnectionManagerBuilder.create()
        .setMaxConnTotal(50)
        .setDefaultConnectionConfig(ConnectionConfig.custom()
            .setConnectTimeout(Timeout.ofSeconds(3))
            .setSocketTimeout(Timeout.ofSeconds(30))
            .build())
        .build();
    cm.setDefaultMaxPerRoute(20);

    this.httpClient = HttpClients.custom()
        .setConnectionManager(cm)
        .setDefaultRequestConfig(RequestConfig.custom()
            .setConnectionRequestTimeout(Timeout.ofSeconds(3))
            .setResponseTimeout(Timeout.ofSeconds(30))
            .build())
        .evictExpiredConnections()
        .evictIdleConnections(TimeValue.ofSeconds(30))
        .build();

    // ── Separate client for uploads / DICOM bulk transfers (90 s) ────────
    PoolingHttpClientConnectionManager heavyCm = PoolingHttpClientConnectionManagerBuilder.create()
        .setMaxConnTotal(24)
        .setDefaultConnectionConfig(ConnectionConfig.custom()
            .setConnectTimeout(Timeout.ofSeconds(5))
            .setSocketTimeout(Timeout.ofSeconds(90))
            .build())
        .build();
    // A study fetched by image streaming stores several images at once (at most 16), and searches share this pool.
    heavyCm.setDefaultMaxPerRoute(24);

    this.heavyHttpClient = HttpClients.custom()
        .setConnectionManager(heavyCm)
        .setDefaultRequestConfig(RequestConfig.custom()
            .setConnectionRequestTimeout(Timeout.ofSeconds(5))
            .setResponseTimeout(Timeout.ofSeconds(90))
            .build())
        .evictExpiredConnections()
        .evictIdleConnections(TimeValue.ofSeconds(60))
        .build();

    HttpComponentsClientHttpRequestFactory factory =
        new HttpComponentsClientHttpRequestFactory(httpClient);
    HttpComponentsClientHttpRequestFactory heavyFactory =
        new HttpComponentsClientHttpRequestFactory(heavyHttpClient);

    this.restTemplate = builder
        .basicAuthentication(username, password)
        .requestFactory(() -> factory)
        .build();

    this.heavyRestTemplate = builder
        .basicAuthentication(username, password)
        .requestFactory(() -> heavyFactory)
        .build();
  }

  @PreDestroy
  void close() {
    try { httpClient.close(); } catch (Exception ignored) {}
    try { heavyHttpClient.close(); } catch (Exception ignored) {}
  }

  // ── Circuit breaker helpers ──────────────────────────────────────────────

  private void guardCircuit() {
    if (failStreak.get() >= CIRCUIT_THRESHOLD) {
      throw new RestClientException(
          "Orthanc circuit open — " + failStreak.get() + " consecutive failures; "
              + "check PACS connectivity");
    }
  }

  private void onSuccess() { failStreak.set(0); }
  private void onFailure() { failStreak.incrementAndGet(); }

  /**
   * Fetches study metadata from Orthanc and returns a {@link OrthancStudyInfo} with DICOM tags.
   * Returns null on failure — callers should proceed without the enrichment.
   */
  @SuppressWarnings("unchecked")
  public OrthancStudyInfo fetchStudy(String orthancStudyId) {
    try {
      String url = orthancBaseUrl + "/studies/" + orthancStudyId;
      HttpHeaders headers = new HttpHeaders();
      headers.set("Accept", "application/json");
      ResponseEntity<Map> response =
          restTemplate.exchange(url, HttpMethod.GET, new HttpEntity<>(headers), Map.class);

      if (!response.getStatusCode().is2xxSuccessful() || response.getBody() == null) {
        return null;
      }

      Map<String, Object> body = response.getBody();
      Map<String, Object> mainTags = (Map<String, Object>) body.get("MainDicomTags");
      Map<String, Object> patientTags = (Map<String, Object>) body.get("PatientMainDicomTags");

      if (mainTags == null) return null;

      String studyInstanceUid = (String) mainTags.get("StudyInstanceUID");
      String accessionNumber = (String) mainTags.get("AccessionNumber");
      String description = (String) mainTags.get("StudyDescription");
      String modality = extractModality(body);

      String patientId = patientTags != null ? (String) patientTags.get("PatientID") : null;
      String patientName = patientTags != null ? (String) patientTags.get("PatientName") : null;

      LocalDate studyDate = parseDate((String) mainTags.get("StudyDate"));

      int seriesCount = 0;
      int imageCount = 0;
      var seriesList = (java.util.List<?>) body.get("Series");
      if (seriesList != null) {
        seriesCount = seriesList.size();
        for (Object sId : seriesList) {
          try {
            String sUrl = orthancBaseUrl + "/series/" + sId;
            ResponseEntity<Map> sRes =
                restTemplate.exchange(sUrl, HttpMethod.GET, HttpEntity.EMPTY, Map.class);
            if (sRes.getStatusCode().is2xxSuccessful() && sRes.getBody() != null) {
              var instList = (java.util.List<?>) sRes.getBody().get("Instances");
              if (instList != null) imageCount += instList.size();
            }
          } catch (Exception ignored) {}
        }
      }

      return new OrthancStudyInfo(
          studyInstanceUid, patientId, patientName, studyDate,
          description, accessionNumber, modality, seriesCount, imageCount);

    } catch (RestClientException e) {
      log.warn("Could not fetch study {} from Orthanc: {}", orthancStudyId, e.getMessage());
      return null;
    }
  }

  @SuppressWarnings("unchecked")
  private String extractModality(Map<String, Object> body) {
    try {
      var series = (java.util.List<?>) body.get("Series");
      // Modality is per-series; take the first one for the study-level value
      if (series != null && !series.isEmpty()) {
        String firstSeriesId = (String) series.get(0);
        String url = orthancBaseUrl + "/series/" + firstSeriesId;
        ResponseEntity<Map> res =
            restTemplate.exchange(url, HttpMethod.GET, HttpEntity.EMPTY, Map.class);
        if (res.getStatusCode().is2xxSuccessful() && res.getBody() != null) {
          Map<String, Object> seriesTags = (Map<String, Object>) res.getBody().get("MainDicomTags");
          if (seriesTags != null) return (String) seriesTags.get("Modality");
        }
      }
    } catch (Exception e) {
      log.debug("Could not fetch modality from Orthanc: {}", e.getMessage());
    }
    return null;
  }

  private LocalDate parseDate(String dicomDate) {
    if (dicomDate == null || dicomDate.length() != 8) return null;
    try {
      return LocalDate.of(
          Integer.parseInt(dicomDate.substring(0, 4)),
          Integer.parseInt(dicomDate.substring(4, 6)),
          Integer.parseInt(dicomDate.substring(6, 8)));
    } catch (NumberFormatException e) {
      return null;
    }
  }

  /**
   * Uploads a single DICOM instance to Orthanc (POST /instances).
   * Returns the Orthanc instance ID assigned on success, or {@code null} when Orthanc already held this exact
   * instance and changed nothing (status {@code AlreadyStored}).
   * Throws {@link OrthancUploadException} on any failure so callers can surface a specific message.
   */
  public String uploadInstance(byte[] dicomBytes) {
    try {
      String url = orthancBaseUrl + "/instances";
      HttpHeaders headers = new HttpHeaders();
      headers.setContentType(org.springframework.http.MediaType.valueOf("application/dicom"));
      HttpEntity<byte[]> request = new HttpEntity<>(dicomBytes, headers);
      ResponseEntity<java.util.Map> response =
          heavyRestTemplate.exchange(url, HttpMethod.POST, request, java.util.Map.class);
      if (!response.getStatusCode().is2xxSuccessful() || response.getBody() == null) {
        throw new OrthancUploadException("Orthanc returned HTTP " + response.getStatusCode().value());
      }
      return idOfNewInstance(response.getBody());
    } catch (OrthancUploadException e) {
      throw e;
    } catch (org.springframework.web.client.ResourceAccessException e) {
      log.warn("Cannot reach Orthanc PACS: {}", e.getMessage());
      throw new OrthancUploadException("Cannot reach Orthanc PACS — check that the PACS service is running");
    } catch (RestClientException e) {
      log.warn("Failed to upload DICOM instance to Orthanc: {}", e.getMessage());
      throw new OrthancUploadException("PACS error: " + e.getMessage());
    }
  }

  /** An instance in our PACS, and whether it was there before it was stored again. */
  public record StoredInstance(String id, boolean alreadyHeld) {}

  /** Stores a DICOM file, read from disk so that a large object is never held in memory. */
  @SuppressWarnings("unchecked")
  public StoredInstance storeInstance(java.nio.file.Path file) {
    HttpHeaders headers = new HttpHeaders();
    headers.setContentType(org.springframework.http.MediaType.valueOf("application/dicom"));
    Map<String, Object> answer = heavyRestTemplate.postForObject(orthancBaseUrl + "/instances",
        new HttpEntity<>(new org.springframework.core.io.FileSystemResource(file), headers), Map.class);
    if (answer == null || answer.get("ID") == null) {
      throw new OrthancUploadException("The PACS did not store the image");
    }
    return new StoredInstance(answer.get("ID").toString(), "AlreadyStored".equals(answer.get("Status")));
  }

  /** The tags (keyword to value) of one instance. */
  @SuppressWarnings("unchecked")
  public Map<String, Object> instanceTags(String instanceId) {
    return restTemplate.getForObject(orthancBaseUrl + "/instances/{id}/simplified-tags", Map.class, instanceId);
  }

  /** The instance ID from Orthanc's answer to POST /instances, or null when the answer says it was already stored. */
  static String idOfNewInstance(java.util.Map<?, ?> answer) {
    return "AlreadyStored".equals(answer.get("Status")) ? null : (String) answer.get("ID");
  }

  /**
   * Deletes a study from Orthanc PACS by its Orthanc study ID.
   * This removes all series and instances (DICOM images) belonging to the study.
   * Returns true if deleted successfully, false if the study was not found (already gone).
   * Throws RuntimeException on connectivity failures.
   */
  public boolean deleteStudy(String orthancStudyId) {
    try {
      String url = orthancBaseUrl + "/studies/" + orthancStudyId;
      ResponseEntity<String> response =
          restTemplate.exchange(url, HttpMethod.DELETE, HttpEntity.EMPTY, String.class);
      if (response.getStatusCode().is2xxSuccessful()) {
        log.info("Deleted study {} from Orthanc PACS", orthancStudyId);
        return true;
      }
      log.warn("Orthanc returned {} when deleting study {}", response.getStatusCode(), orthancStudyId);
      return false;
    } catch (org.springframework.web.client.HttpClientErrorException.NotFound e) {
      log.info("Study {} not found in Orthanc (already deleted)", orthancStudyId);
      return false;
    } catch (RestClientException e) {
      log.error("Failed to delete study {} from Orthanc: {}", orthancStudyId, e.getMessage());
      throw new RuntimeException("Cannot delete study from PACS: " + e.getMessage(), e);
    }
  }

  // ── Study inventory (reconciliation) ──────────────────────────────────────

  /**
   * Returns the IDs of every study stored in Orthanc.
   *
   * @throws RestClientException if Orthanc is unreachable — callers must not treat an outage as
   *     an empty archive
   */
  public java.util.List<String> listStudyIds() {
    String[] ids = restTemplate.getForObject(orthancBaseUrl + "/studies", String[].class);
    return ids != null ? java.util.List.of(ids) : java.util.List.of();
  }

  /**
   * True when Orthanc reports the study as stable, i.e. no new instance has arrived for
   * {@code StableAge} seconds. Studies still being received from a scanner return false.
   */
  @SuppressWarnings("unchecked")
  public boolean isStudyStable(String orthancStudyId) {
    Map<String, Object> study =
        restTemplate.getForObject(orthancBaseUrl + "/studies/" + orthancStudyId, Map.class);
    return study != null && Boolean.TRUE.equals(study.get("IsStable"));
  }

  /** Orthanc /statistics (counts and disk usage). Throws if Orthanc is unreachable. */
  @SuppressWarnings("unchecked")
  public Map<String, Object> statistics() {
    Map<String, Object> s = restTemplate.getForObject(orthancBaseUrl + "/statistics", Map.class);
    return s != null ? s : Map.of();
  }

  // ── Patient / study corrections ───────────────────────────────────────────

  /** Outcome of an Orthanc modify / merge / split: the resulting study and any failed instances. */
  public record OrthancChange(String studyId, int failedInstances) {}

  private static final java.util.List<String> KEEP_UIDS =
      java.util.List.of("StudyInstanceUID", "SeriesInstanceUID", "SOPInstanceUID");

  /**
   * Rewrites patient tags on every instance of a study, keeping all DICOM UIDs (reports,
   * viewer links and DICOMweb references stay valid). The original is removed; the study's
   * Orthanc ID changes because it is derived from the PatientID.
   */
  public OrthancChange modifyStudyPatient(String orthancStudyId, Map<String, String> replace) {
    Map<String, Object> body = Map.of("Replace", replace, "Keep", KEEP_UIDS, "Force", true, "KeepSource", false);
    return change(orthancBaseUrl + "/studies/" + orthancStudyId + "/modify", body, "ID");
  }

  /** Moves series into a target study (they take its patient/study tags). Sources are removed. */
  public OrthancChange mergeIntoStudy(String targetStudyId, java.util.List<String> seriesIds) {
    Map<String, Object> body = Map.of("Resources", seriesIds, "KeepSource", false);
    return change(orthancBaseUrl + "/studies/" + targetStudyId + "/merge", body, "TargetStudy");
  }

  /** Moves series out of a study into a brand-new study. Returns the new study. */
  public OrthancChange splitStudy(String studyId, java.util.List<String> seriesIds) {
    Map<String, Object> body = Map.of("Series", seriesIds, "KeepSource", false);
    return change(orthancBaseUrl + "/studies/" + studyId + "/split", body, "TargetStudy");
  }

  /** Orthanc IDs of the series in a study. */
  @SuppressWarnings("unchecked")
  public java.util.List<String> studySeriesIds(String orthancStudyId) {
    Map<String, Object> study = restTemplate.getForObject(orthancBaseUrl + "/studies/" + orthancStudyId, Map.class);
    Object series = study != null ? study.get("Series") : null;
    return series instanceof java.util.List<?> l ? l.stream().map(Object::toString).toList() : java.util.List.of();
  }

  @SuppressWarnings("unchecked")
  private OrthancChange change(String url, Map<String, Object> body, String studyIdKey) {
    HttpHeaders headers = new HttpHeaders();
    headers.setContentType(org.springframework.http.MediaType.APPLICATION_JSON);
    Map<String, Object> res = restTemplate.postForObject(url, new HttpEntity<>(body, headers), Map.class);
    if (res == null) {
      throw new RestClientException("Orthanc returned no result");
    }
    Object id = res.get(studyIdKey) != null ? res.get(studyIdKey) : res.get("ID");
    int failed = res.get("FailedInstancesCount") instanceof Number n ? n.intValue() : 0;
    if (id == null) {
      throw new RestClientException("Orthanc did not return the resulting study");
    }
    return new OrthancChange(id.toString(), failed);
  }

  // ── Query / Retrieve against a remote PACS (Orthanc as SCU) ────────────────

  /**
   * C-FIND at study level on a registered node; returns each answer's main tags
   * (simplified: {@code {"PatientName": "...", ...}}).
   *
   * @throws RestClientException if Orthanc or the remote node fails
   */
  public java.util.List<Map<String, Object>> queryStudies(String modalityName, Map<String, String> query) {
    return query(modalityName, "Study", query);
  }

  /** As {@link #queryStudies}, at any level: {@code Study}, {@code Series} or {@code Instance}. */
  @SuppressWarnings("unchecked")
  public java.util.List<Map<String, Object>> query(String modalityName, String level, Map<String, String> query) {
    HttpHeaders headers = new HttpHeaders();
    headers.setContentType(org.springframework.http.MediaType.APPLICATION_JSON);
    Map<String, Object> body = Map.of("Level", level, "Query", query);
    // A search over weeks of a busy archive can outlast the ordinary response timeout.
    Map<String, Object> created = heavyRestTemplate.postForObject(
        orthancBaseUrl + "/modalities/" + modalityName + "/query", new HttpEntity<>(body, headers), Map.class);
    if (created == null || created.get("ID") == null) {
      throw new RestClientException("Orthanc did not return a query id");
    }
    String queryId = created.get("ID").toString();
    try {
      java.util.List<Map<String, Object>> answers = restTemplate.getForObject(
          orthancBaseUrl + "/queries/" + queryId + "/answers?expand&simplify", java.util.List.class);
      return answers != null ? answers : java.util.List.of();
    } finally {
      try {
        restTemplate.delete(orthancBaseUrl + "/queries/" + queryId);
      } catch (RestClientException e) {
        log.debug("Could not delete Orthanc query {}: {}", queryId, e.getMessage());
      }
    }
  }

  /** Orthanc's identifier of the study with this StudyInstanceUID, when it holds it. */
  public java.util.Optional<String> findStudyId(String studyInstanceUid) {
    HttpHeaders headers = new HttpHeaders();
    headers.setContentType(org.springframework.http.MediaType.APPLICATION_JSON);
    Map<String, Object> body = Map.of("Level", "Study", "Query", Map.of("StudyInstanceUID", studyInstanceUid));
    String[] ids = restTemplate.postForObject(
        orthancBaseUrl + "/tools/find", new HttpEntity<>(body, headers), String[].class);
    return ids == null || ids.length == 0 ? java.util.Optional.empty() : java.util.Optional.of(ids[0]);
  }

  /**
   * Asks a remote node to send one study to us (C-MOVE with our own AE title as target).
   * Asynchronous: returns the Orthanc job id.
   */
  @SuppressWarnings("unchecked")
  public String retrieveStudy(String modalityName, String studyInstanceUid, String ourAet) {
    HttpHeaders headers = new HttpHeaders();
    headers.setContentType(org.springframework.http.MediaType.APPLICATION_JSON);
    Map<String, Object> body = Map.of(
        "Level", "Study",
        "Resources", java.util.List.of(Map.of("StudyInstanceUID", studyInstanceUid)),
        "TargetAet", ourAet,
        "Synchronous", false);
    Map<String, Object> job = restTemplate.postForObject(
        orthancBaseUrl + "/modalities/" + modalityName + "/move", new HttpEntity<>(body, headers), Map.class);
    if (job == null || job.get("ID") == null) {
      throw new RestClientException("Orthanc did not return a job id");
    }
    return job.get("ID").toString();
  }

  /** State of an Orthanc job: {@code State} (Pending/Running/Success/Failure…), {@code Progress}, {@code ErrorDescription}. */
  @SuppressWarnings("unchecked")
  public Map<String, Object> getJob(String jobId) {
    Map<String, Object> job = restTemplate.getForObject(orthancBaseUrl + "/jobs/" + jobId, Map.class);
    return job != null ? job : Map.of();
  }

  /** Our own DICOM AE title, as configured in Orthanc. */
  @SuppressWarnings("unchecked")
  public String ownAet() {
    Map<String, Object> system = restTemplate.getForObject(orthancBaseUrl + "/system", Map.class);
    Object aet = system != null ? system.get("DicomAet") : null;
    return aet != null ? aet.toString() : "ORTHANC";
  }

  // ── Modality Worklist (Orthanc worklists plugin) ──────────────────────────

  /**
   * Publishes a worklist item ({@code {"Tags": {...}}}) and returns its Orthanc id.
   *
   * @throws RestClientException if circuit is open, Orthanc is unreachable, or rejects the item
   */
  @SuppressWarnings("unchecked")
  public String createWorklist(Map<String, Object> body) {
    guardCircuit();
    try {
      HttpHeaders headers = new HttpHeaders();
      headers.setContentType(org.springframework.http.MediaType.APPLICATION_JSON);
      Map<String, Object> res = restTemplate.postForObject(
          orthancBaseUrl + "/worklists/create", new HttpEntity<>(body, headers), Map.class);
      Object id = res != null ? res.get("ID") : null;
      if (id == null) {
        throw new RestClientException("Orthanc did not return a worklist id");
      }
      onSuccess();
      return id.toString();
    } catch (RestClientException e) {
      onFailure();
      throw e;
    }
  }

  /**
   * Withdraws a worklist item. An item that is already gone counts as withdrawn.
   *
   * @throws RestClientException if Orthanc is unreachable
   */
  public void deleteWorklist(String worklistId) {
    guardCircuit();
    try {
      restTemplate.exchange(orthancBaseUrl + "/worklists/" + worklistId,
          HttpMethod.DELETE, HttpEntity.EMPTY, String.class);
      onSuccess();
    } catch (org.springframework.web.client.HttpClientErrorException.NotFound e) {
      onSuccess(); // already gone — counts as success
      log.debug("Worklist {} already removed from Orthanc", worklistId);
    } catch (RestClientException e) {
      onFailure();
      throw e;
    }
  }

  /**
   * IDs of all worklist items currently published on Orthanc.
   *
   * @throws RestClientException if circuit is open or Orthanc is unreachable
   */
  @SuppressWarnings("unchecked")
  public java.util.Set<String> listWorklistIds() {
    guardCircuit();
    try {
      java.util.List<Map<String, Object>> items = restTemplate.getForObject(
          orthancBaseUrl + "/worklists/?format=Short", java.util.List.class);
      java.util.Set<String> ids = new java.util.HashSet<>();
      if (items != null) {
        for (Object item : items) {
          if (item instanceof Map<?, ?> m && m.get("ID") != null) {
            ids.add(m.get("ID").toString());
          } else if (item instanceof String s) {
            ids.add(s);
          }
        }
      }
      onSuccess();
      return ids;
    } catch (RestClientException e) {
      onFailure();
      throw e;
    }
  }

  // ── DICOM Node management ─────────────────────────────────────────────────

  /**
   * Returns all configured DICOM modalities from Orthanc as a list of their names.
   */
  @SuppressWarnings("unchecked")
  public java.util.List<String> listModalities() {
    try {
      ResponseEntity<java.util.List> res =
          restTemplate.exchange(orthancBaseUrl + "/modalities", HttpMethod.GET,
              HttpEntity.EMPTY, java.util.List.class);
      if (res.getStatusCode().is2xxSuccessful() && res.getBody() != null) {
        return (java.util.List<String>) res.getBody();
      }
      return java.util.List.of();
    } catch (RestClientException e) {
      log.warn("Could not list Orthanc modalities: {}", e.getMessage());
      return java.util.List.of();
    }
  }

  /**
   * Returns the configuration for a named modality (AET, Host, Port, Manufacturer), or an empty map when Orthanc
   * has none. {@code /modalities/{name}} itself only lists what can be done with the node.
   */
  @SuppressWarnings("unchecked")
  public Map<String, Object> getModality(String name) {
    try {
      ResponseEntity<Map> res =
          restTemplate.exchange(orthancBaseUrl + "/modalities/{name}/configuration",
              HttpMethod.GET, HttpEntity.EMPTY, Map.class, name);
      if (res.getStatusCode().is2xxSuccessful() && res.getBody() != null) {
        return res.getBody();
      }
      return Map.of();
    } catch (RestClientException e) {
      log.warn("Could not get Orthanc modality {}: {}", name, e.getMessage());
      return Map.of();
    }
  }

  /**
   * Creates or updates a DICOM modality in Orthanc.
   */
  public void putModality(String name, String aet, String host, int port, String manufacturer,
      Map<String, Object> permissionFlags) {
    try {
      Map<String, Object> body = new java.util.LinkedHashMap<>();
      body.put("AET", aet);
      body.put("Host", host);
      body.put("Port", port);
      body.put("Manufacturer", manufacturer != null ? manufacturer : "Generic");
      // Explicit flags: Orthanc would otherwise default every Allow* permission to true.
      body.putAll(permissionFlags);
      HttpHeaders headers = new HttpHeaders();
      headers.setContentType(org.springframework.http.MediaType.APPLICATION_JSON);
      restTemplate.exchange(orthancBaseUrl + "/modalities/" + name,
          HttpMethod.PUT, new HttpEntity<>(body, headers), String.class);
    } catch (RestClientException e) {
      throw new RuntimeException("Failed to configure DICOM node in Orthanc: " + e.getMessage(), e);
    }
  }

  /**
   * Removes a DICOM modality from Orthanc.
   */
  public void deleteModality(String name) {
    try {
      restTemplate.exchange(orthancBaseUrl + "/modalities/" + name,
          HttpMethod.DELETE, HttpEntity.EMPTY, String.class);
    } catch (org.springframework.web.client.HttpClientErrorException.NotFound e) {
      log.info("Modality {} not found in Orthanc (already removed)", name);
    } catch (RestClientException e) {
      throw new RuntimeException("Failed to remove DICOM node: " + e.getMessage(), e);
    }
  }

  /**
   * Sends a C-ECHO (DICOM ping) to verify connectivity with a named modality.
   * Returns the round-trip time in milliseconds, or -1 if the echo fails.
   */
  public long echoModality(String name) {
    try {
      HttpHeaders headers = new HttpHeaders();
      headers.setContentType(org.springframework.http.MediaType.APPLICATION_JSON);
      long start = System.currentTimeMillis();
      ResponseEntity<Map> res = restTemplate.exchange(
          orthancBaseUrl + "/modalities/" + name + "/echo",
          HttpMethod.POST, new HttpEntity<>(Map.of(), headers), Map.class);
      if (res.getStatusCode().is2xxSuccessful()) {
        return System.currentTimeMillis() - start;
      }
      return -1L;
    } catch (RestClientException e) {
      log.info("C-ECHO to {} failed: {}", name, e.getMessage());
      return -1L;
    }
  }

  /** A new instance: its Orthanc ID and the Orthanc ID of the study it was filed under. */
  public record CreatedInstance(String id, String studyId) {}

  /**
   * Creates a DICOM instance via Orthanc's /tools/create-dicom endpoint.
   * @param body  JSON payload with at least a "Tags" key.
   */
  public CreatedInstance createDicomInstance(java.util.Map<String, Object> body) {
    HttpHeaders headers = new HttpHeaders();
    headers.setContentType(org.springframework.http.MediaType.APPLICATION_JSON);
    @SuppressWarnings("unchecked")
    java.util.Map<String, Object> resp = restTemplate.postForObject(
        orthancBaseUrl + "/tools/create-dicom",
        new HttpEntity<>(body, headers),
        java.util.Map.class);
    if (resp == null || !resp.containsKey("ID")) {
      throw new RuntimeException("Orthanc /tools/create-dicom returned unexpected response");
    }
    return new CreatedInstance((String) resp.get("ID"), (String) resp.get("ParentStudy"));
  }

  /**
   * The tags (keyword to value) of one instance of a study, from which its patient and study values can be copied.
   * Throws when the study does not exist or holds no instance.
   */
  @SuppressWarnings("unchecked")
  public Map<String, Object> sampleInstanceTags(String orthancStudyId) {
    Map<String, Object> series = restTemplate.getForObject(
        orthancBaseUrl + "/series/{id}", Map.class, studySeriesIds(orthancStudyId).stream().findFirst().orElseThrow());
    Object instanceId = ((java.util.List<?>) series.get("Instances")).get(0);
    return restTemplate.getForObject(orthancBaseUrl + "/instances/{id}/simplified-tags", Map.class, instanceId);
  }

  public void deleteInstance(String instanceId) {
    restTemplate.delete(orthancBaseUrl + "/instances/{id}", instanceId);
  }

  /** Sends a study to a registered DICOM modality via C-STORE (Orthanc /modalities/{name}/store). */
  public void sendStudyToModality(String orthancStudyId, String modalityName) {
    try {
      HttpHeaders headers = new HttpHeaders();
      headers.setContentType(org.springframework.http.MediaType.APPLICATION_JSON);
      // Orthanc /store accepts an array of resource IDs
      heavyRestTemplate.exchange(
          orthancBaseUrl + "/modalities/" + modalityName + "/store",
          HttpMethod.POST,
          new HttpEntity<>(List.of(orthancStudyId), headers),
          Void.class);
      log.info("C-STORE sent orthancId={} to modality={}", orthancStudyId, modalityName);
    } catch (RestClientException e) {
      throw new RuntimeException("C-STORE to " + modalityName + " failed: " + e.getMessage(), e);
    }
  }

  public static final class OrthancUploadException extends RuntimeException {
    public OrthancUploadException(String message) { super(message); }
  }

  /** One series of a study as Orthanc reports it. */
  public record OrthancSeriesInfo(
      String orthancId, Integer seriesNumber, String description, String modality, int instanceCount) {}

  /**
   * The study's series ({@code GET /studies/{id}/series}, expanded). Returns an empty list
   * when Orthanc cannot be reached — callers keep what they already have.
   */
  @SuppressWarnings("unchecked")
  public java.util.List<OrthancSeriesInfo> fetchSeries(String orthancStudyId) {
    try {
      ResponseEntity<java.util.List> res = restTemplate.exchange(
          orthancBaseUrl + "/studies/" + orthancStudyId + "/series",
          HttpMethod.GET, HttpEntity.EMPTY, java.util.List.class);
      if (!res.getStatusCode().is2xxSuccessful() || res.getBody() == null) {
        return java.util.List.of();
      }
      java.util.List<OrthancSeriesInfo> out = new java.util.ArrayList<>();
      for (Object o : res.getBody()) {
        Map<String, Object> s = (Map<String, Object>) o;
        Map<String, Object> tags = (Map<String, Object>) s.getOrDefault("MainDicomTags", Map.of());
        java.util.List<?> instances = (java.util.List<?>) s.getOrDefault("Instances", java.util.List.of());
        out.add(new OrthancSeriesInfo(
            (String) s.get("ID"),
            parseInt((String) tags.get("SeriesNumber")),
            (String) tags.get("SeriesDescription"),
            (String) tags.get("Modality"),
            instances.size()));
      }
      return out;
    } catch (RestClientException e) {
      log.warn("Could not list series of study {} from Orthanc: {}", orthancStudyId, e.getMessage());
      return java.util.List.of();
    }
  }

  private static Integer parseInt(String value) {
    if (value == null || value.isBlank()) return null;
    try {
      return Integer.valueOf(value.trim());
    } catch (NumberFormatException e) {
      return null;
    }
  }

  public record OrthancStudyInfo(
      String studyInstanceUid,
      String patientId,
      String patientName,
      LocalDate studyDate,
      String description,
      String accessionNumber,
      String modality,
      int seriesCount,
      int imageCount) {}
}
