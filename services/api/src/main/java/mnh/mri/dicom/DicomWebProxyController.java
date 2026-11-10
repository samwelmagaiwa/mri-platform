package mnh.mri.dicom;

import jakarta.servlet.http.HttpServletRequest;
import java.util.Collections;
import java.util.Enumeration;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.web.client.RestTemplateBuilder;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.client.RestTemplate;

/**
 * JWT-gated DICOMweb proxy (T1-14 / T1-17).
 * All requests to /api/v1/dicomweb/** require a valid JWT (enforced by Spring Security).
 * Forwards the request to Orthanc's DICOMweb endpoint with Basic auth credentials.
 */
@RestController
@RequestMapping("/api/v1/dicomweb")
public class DicomWebProxyController {

  private static final Logger log = LoggerFactory.getLogger(DicomWebProxyController.class);

  private static final List<String> PASS_THROUGH_HEADERS = List.of(
      "Accept", "Accept-Encoding", "Cache-Control", "Content-Type");

  private final RestTemplate restTemplate;
  private final String orthancDicomWebBase;

  public DicomWebProxyController(
      RestTemplateBuilder builder,
      @Value("${orthanc.base-url:http://orthanc:8042}") String orthancBaseUrl,
      @Value("${orthanc.username:orthanc}") String username,
      @Value("${orthanc.password:}") String password) {
    this.orthancDicomWebBase = orthancBaseUrl + "/dicom-web";
    this.restTemplate = builder
        .basicAuthentication(username, password)
        .setReadTimeout(java.time.Duration.ofSeconds(300))
        .build();
  }

  @RequestMapping(value = "/**", method = {
      RequestMethod.GET, RequestMethod.POST, RequestMethod.OPTIONS
  })
  public ResponseEntity<byte[]> proxy(HttpServletRequest request) {
    String path = request.getRequestURI().replaceFirst("/api/v1/dicomweb", "");
    String queryString = request.getQueryString();
    String targetUrl = orthancDicomWebBase + path
        + (queryString != null ? "?" + queryString : "");

    HttpHeaders headers = new HttpHeaders();
    Enumeration<String> headerNames = request.getHeaderNames();
    if (headerNames != null) {
      Collections.list(headerNames).stream()
          .filter(name -> PASS_THROUGH_HEADERS.stream()
              .anyMatch(h -> h.equalsIgnoreCase(name)))
          .forEach(name -> headers.set(name, request.getHeader(name)));
    }

    HttpMethod method = HttpMethod.valueOf(request.getMethod());
    HttpEntity<byte[]> entity = new HttpEntity<>(headers);

    try {
      ResponseEntity<byte[]> response =
          restTemplate.exchange(targetUrl, method, entity, byte[].class);

      HttpHeaders responseHeaders = new HttpHeaders();
      response.getHeaders().forEach((key, value) -> {
        if (!"Transfer-Encoding".equalsIgnoreCase(key)) {
          responseHeaders.put(key, value);
        }
      });

      return ResponseEntity.status(response.getStatusCode())
          .headers(responseHeaders)
          .body(response.getBody());

    } catch (Exception e) {
      log.error("DICOMweb proxy error for path {}: {}", path, e.getMessage());
      return ResponseEntity.status(502).build();
    }
  }
}
