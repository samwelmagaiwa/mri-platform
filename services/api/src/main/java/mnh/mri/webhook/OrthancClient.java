package mnh.mri.webhook;

import java.time.LocalDate;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.web.client.RestTemplateBuilder;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.ResponseEntity;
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

  private final RestTemplate restTemplate;
  private final String orthancBaseUrl;

  public OrthancClient(
      RestTemplateBuilder builder,
      @Value("${orthanc.base-url:http://orthanc:8042}") String orthancBaseUrl,
      @Value("${orthanc.username:orthanc}") String username,
      @Value("${orthanc.password:}") String password) {
    this.orthancBaseUrl = orthancBaseUrl;
    this.restTemplate = builder
        .basicAuthentication(username, password)
        .setConnectTimeout(java.time.Duration.ofSeconds(15))
        .setReadTimeout(java.time.Duration.ofSeconds(120))
        .build();
  }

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
   * Returns the Orthanc instance ID assigned on success.
   * Throws {@link OrthancUploadException} on any failure so callers can surface a specific message.
   */
  public String uploadInstance(byte[] dicomBytes) {
    try {
      String url = orthancBaseUrl + "/instances";
      HttpHeaders headers = new HttpHeaders();
      headers.setContentType(org.springframework.http.MediaType.valueOf("application/dicom"));
      HttpEntity<byte[]> request = new HttpEntity<>(dicomBytes, headers);
      ResponseEntity<java.util.Map> response =
          restTemplate.exchange(url, HttpMethod.POST, request, java.util.Map.class);
      if (!response.getStatusCode().is2xxSuccessful() || response.getBody() == null) {
        throw new OrthancUploadException("Orthanc returned HTTP " + response.getStatusCode().value());
      }
      return (String) response.getBody().get("ID");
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
   * Returns the configuration for a named modality (AET, Host, Port, Manufacturer).
   */
  @SuppressWarnings("unchecked")
  public Map<String, Object> getModality(String name) {
    try {
      ResponseEntity<Map> res =
          restTemplate.exchange(orthancBaseUrl + "/modalities/" + name,
              HttpMethod.GET, HttpEntity.EMPTY, Map.class);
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
  public void putModality(String name, String aet, String host, int port, String manufacturer) {
    try {
      var body = Map.of("AET", aet, "Host", host, "Port", port,
          "Manufacturer", manufacturer != null ? manufacturer : "Generic");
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

  /** Sends a study to a registered DICOM modality via C-STORE (Orthanc /modalities/{name}/store). */
  public void sendStudyToModality(String orthancStudyId, String modalityName) {
    try {
      HttpHeaders headers = new HttpHeaders();
      headers.setContentType(org.springframework.http.MediaType.APPLICATION_JSON);
      // Orthanc /store accepts an array of resource IDs
      restTemplate.exchange(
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
