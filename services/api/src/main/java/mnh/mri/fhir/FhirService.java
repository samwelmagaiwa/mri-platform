package mnh.mri.fhir;

import java.time.Instant;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.web.client.RestTemplateBuilder;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestTemplate;

/**
 * Lightweight FHIR R4 client for reading patient demographics from the hospital HIS.
 * Returns null (with fhirAvailable=false) if the FHIR server is unreachable or unconfigured.
 */
@Service
public class FhirService {

  private static final Logger log = LoggerFactory.getLogger(FhirService.class);

  private final RestTemplate restTemplate;
  private final String fhirBaseUrl;
  private final boolean configured;

  public FhirService(
      RestTemplateBuilder builder,
      @Value("${fhir.base-url:}") String fhirBaseUrl) {
    this.fhirBaseUrl = fhirBaseUrl;
    this.configured = fhirBaseUrl != null && !fhirBaseUrl.isBlank();
    this.restTemplate = builder
        .setConnectTimeout(java.time.Duration.ofSeconds(5))
        .setReadTimeout(java.time.Duration.ofSeconds(10))
        .build();
  }

  public boolean isConfigured() {
    return configured;
  }

  /**
   * Fetches FHIR Patient by identifier (the hospital patient ID).
   * Returns null if unavailable; callers should set fhirAvailable=false in that case.
   */
  @SuppressWarnings("unchecked")
  public FhirPatientDto fetchPatient(String patientId) {
    if (!configured || patientId == null || patientId.isBlank()) {
      return null;
    }

    try {
      HttpHeaders headers = new HttpHeaders();
      headers.set("Accept", "application/fhir+json");
      HttpEntity<Void> entity = new HttpEntity<>(headers);

      String url = fhirBaseUrl + "/Patient?identifier=" + patientId + "&_count=1";
      ResponseEntity<Map> response =
          restTemplate.exchange(url, HttpMethod.GET, entity, Map.class);

      if (!response.getStatusCode().is2xxSuccessful() || response.getBody() == null) {
        return null;
      }

      // Parse FHIR Bundle
      Map<String, Object> bundle = response.getBody();
      var entries = (java.util.List<?>) bundle.get("entry");
      if (entries == null || entries.isEmpty()) {
        return null;
      }

      Map<String, Object> resource = (Map<String, Object>)
          ((Map<String, Object>) entries.get(0)).get("resource");
      if (resource == null) return null;

      String id = (String) resource.get("id");
      String gender = (String) resource.get("gender");
      String birthDate = (String) resource.get("birthDate");
      String name = extractName(resource);

      return new FhirPatientDto(id, name, birthDate, gender);

    } catch (RestClientException e) {
      log.warn("FHIR server unreachable for patient {}: {}", patientId, e.getMessage());
      return null;
    } catch (Exception e) {
      log.warn("Failed to parse FHIR patient response for {}: {}", patientId, e.getMessage());
      return null;
    }
  }

  @SuppressWarnings("unchecked")
  private String extractName(Map<String, Object> resource) {
    var names = (java.util.List<?>) resource.get("name");
    if (names == null || names.isEmpty()) return null;
    Map<String, Object> nameEntry = (Map<String, Object>) names.get(0);
    String family = (String) nameEntry.get("family");
    var given = (java.util.List<?>) nameEntry.get("given");
    String givenName = (given != null && !given.isEmpty()) ? (String) given.get(0) : null;
    if (family != null && givenName != null) return givenName + " " + family;
    if (family != null) return family;
    return givenName;
  }
}
