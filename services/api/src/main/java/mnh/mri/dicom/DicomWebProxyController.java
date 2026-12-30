package mnh.mri.dicom;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import java.util.Collections;
import java.util.Enumeration;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import mnh.mri.dicomnode.RemoteCopyService;
import mnh.mri.audit.AuditService;
import mnh.mri.common.ClientInfo;
import mnh.mri.dicom.token.DicomWebTokenGrant;
import mnh.mri.study.access.StudyAccessPolicy;
import org.springframework.security.core.context.SecurityContextHolder;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.restclient.RestTemplateBuilder;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.client.RestTemplate;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ArrayNode;

@RestController
@RequestMapping("/api/v1/dicomweb")
@Tag(name = "DICOMweb Proxy", description = "JWT-gated DICOMweb proxy to Orthanc PACS (WADO-RS / STOW-RS / QIDO-RS)")
@SecurityRequirement(name = "bearerAuth")
public class DicomWebProxyController {

  private static final Logger log = LoggerFactory.getLogger(DicomWebProxyController.class);
  private static final JsonMapper JSON = JsonMapper.builder().build();

  private static final List<String> PASS_THROUGH_HEADERS = List.of(
      "Accept", "Accept-Encoding", "Cache-Control", "Content-Type");

  private final RestTemplate restTemplate;
  private final String orthancDicomWebBase;
  private final AuditService auditService;
  private final StudyAccessPolicy access;
  private final RemoteCopyService copies;

  public DicomWebProxyController(
      AuditService auditService,
      StudyAccessPolicy access,
      RemoteCopyService copies,
      RestTemplateBuilder builder,
      @Value("${orthanc.base-url:http://orthanc:8042}") String orthancBaseUrl,
      @Value("${orthanc.username:orthanc}") String username,
      @Value("${orthanc.password:}") String password) {
    this.auditService = auditService;
    this.access = access;
    this.copies = copies;
    this.orthancDicomWebBase = orthancBaseUrl + "/dicomweb";
    this.restTemplate = builder
        .basicAuthentication(username, password)
        .readTimeout(java.time.Duration.ofSeconds(300))
        .build();
  }

  @Operation(
      summary = "DICOMweb proxy",
      description =
          "Forwards WADO-RS, STOW-RS, and QIDO-RS requests to Orthanc under /dicom-web. "
              + "Requires a valid JWT, or a DICOMweb token (mnhdw_…) for desktop viewers such as "
              + "3D Slicer — see /api/v1/dicomweb-tokens. "
              + "Orthanc Basic-auth credentials are injected server-side — never exposed to the client. "
              + "A read of a study whose temporary copy was removed first fetches its images again from their server.")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "Response from Orthanc forwarded"),
    @ApiResponse(responseCode = "401", description = "Missing or invalid JWT / DICOMweb token"),
    @ApiResponse(responseCode = "403", description = "DICOMweb token does not cover this study or method, or the login role may not store DICOM"),
    @ApiResponse(responseCode = "404", description = "A doctor (CLINICIAN) asked for anything but a read of one study of their own patients"),
    @ApiResponse(responseCode = "413", description = "STOW-RS request larger than 64 MiB"),
    @ApiResponse(responseCode = "415", description = "STOW-RS request is not multipart/related"),
    @ApiResponse(responseCode = "502", description = "Orthanc unreachable or returned an error, or the images could not be fetched again"),
    @ApiResponse(responseCode = "503", description = "The images are still being fetched from their server; ask again shortly"),
  })
  @RequestMapping(value = "/**", method = {
      RequestMethod.GET, RequestMethod.POST, RequestMethod.OPTIONS
  })
  public ResponseEntity<byte[]> proxy(HttpServletRequest request) {
    String raw = request.getRequestURI().replaceFirst("/api/v1/dicomweb", "");
    // Reject paths that contain dot-dot sequences (URL-decoded or literal) to prevent
    // navigating out of the /dicomweb prefix on the Orthanc server (A10 / path traversal).
    if (raw.contains("..") || raw.contains("%2e%2e") || raw.contains("%2E%2E")) {
      return ResponseEntity.badRequest().build();
    }
    String path = raw;

    // A doctor reads the images of their own patients only: read-only, and always one named study that is theirs.
    // (A personal DICOMweb token carries its own grant, checked by DicomWebTokenFilter.)
    var caller = SecurityContextHolder.getContext().getAuthentication();
    if (currentTokenGrant() == null && access.isClinicianOnly(caller)) {
      boolean read = "GET".equalsIgnoreCase(request.getMethod());
      var studyUid = read ? DicomWebScope.singleStudyUid(path, request.getParameterMap()) : java.util.Optional.<String>empty();
      if (studyUid.isEmpty() || !access.mayViewStudyUid(caller, studyUid.get())) {
        return ResponseEntity.status(404).build();
      }
    }
    // A study read from another server is a temporary copy here: bring its images back if they were removed.
    if ("GET".equalsIgnoreCase(request.getMethod())) {
      UUID userId = caller != null && caller.getPrincipal() instanceof UUID id ? id : null;
      DicomWebScope.singleStudyUid(path, request.getParameterMap()).ifPresent(uid -> copies.ensure(uid, userId));
    }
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

    // Orthanc WADO-RS raw pixel frame requests require Accept: multipart/related.
    // However, /rendered endpoints (e.g. .../frames/1/rendered) return standard image/jpeg or image/png,
    // which Orthanc rejects with 400 "Parameter out of range" if Accept is forced to multipart/related.
    // In addition, standard browser image requests send Accept: image/avif,image/webp,image/*,*/*;q=0.8,
    // which Orthanc DICOMweb plugin also rejects with 400. Force Accept: image/jpeg for /rendered.
    if (path.contains("/rendered")) {
      headers.set("Accept", "image/jpeg");
    } else if (path.contains("/frames/")) {
      headers.set("Accept", "multipart/related; type=\"application/octet-stream\"");
    }

    HttpMethod method = HttpMethod.valueOf(request.getMethod());

    // A login session may store DICOM only as STOW-RS into one study, only with a write role, and
    // only a bounded amount (the viewer's annotations and key images). Personal DICOMweb tokens
    // are checked against their own grant by DicomWebTokenFilter.
    boolean loginWrite = method == HttpMethod.POST && currentTokenGrant() == null;
    String stowStudy = null;
    if (loginWrite) {
      var auth = SecurityContextHolder.getContext().getAuthentication();
      stowStudy = StowPolicy.studyUid(path);
      if (auth == null || !StowPolicy.mayWrite(auth.getAuthorities()) || stowStudy == null) {
        return ResponseEntity.status(403).build();
      }
      if (!StowPolicy.isMultipartRelated(request.getContentType())) {
        return ResponseEntity.status(415).build();
      }
      if (request.getContentLengthLong() > StowPolicy.MAX_BYTES) {
        return ResponseEntity.status(413).build();
      }
    }

    try {
      // STOW-RS (e.g. a segmentation edited in 3D Slicer) carries the DICOM instances
      // as a multipart body; GET/OPTIONS have none.
      byte[] body = null;
      if (method == HttpMethod.POST) {
        // Login sessions are read with a hard cap, whatever Content-Length claims (or omits).
        body = loginWrite
            ? request.getInputStream().readNBytes((int) StowPolicy.MAX_BYTES + 1)
            : request.getInputStream().readAllBytes();
        if (loginWrite && body.length > StowPolicy.MAX_BYTES) {
          return ResponseEntity.status(413).build();
        }
      }
      HttpEntity<byte[]> entity = new HttpEntity<>(body, headers);

      ResponseEntity<byte[]> response =
          restTemplate.exchange(targetUrl, method, entity, byte[].class);

      HttpHeaders responseHeaders = new HttpHeaders();
      response.getHeaders().forEach((key, value) -> {
        if ("Transfer-Encoding".equalsIgnoreCase(key)) {
          return; // stripped: RestTemplate buffers the full body
        }
        if ("Content-Type".equalsIgnoreCase(key)) {
          // Orthanc embeds transfer-syntax inside the type parameter, e.g.:
          //   type="application/octet-stream; transfer-syntax=1.2.840.10008.1.2.1"
          // The DICOMweb standard (PS3.18) requires it at the top level:
          //   type="application/octet-stream"; transfer-syntax=1.2.840.10008.1.2.1
          // Cornerstone3D's multipart parser does an exact string match on the type
          // value and hangs silently when the extra ; is inside the quotes.
          responseHeaders.put(key, value.stream()
              .map(DicomWebProxyController::normalizeDicomwebContentType)
              .toList());
        } else {
          responseHeaders.put(key, value);
        }
      });

      if (loginWrite) {
        recordStow(request, stowStudy, response.getStatusCode().is2xxSuccessful());
      }

      byte[] responseBody = response.getBody();
      DicomWebTokenGrant grant = currentTokenGrant();
      if (grant != null && grant.filtersSeriesList(path)
          && response.getStatusCode().is2xxSuccessful() && responseBody != null) {
        // Series-scoped launch token (e.g. "AI findings in 3D Slicer"): list only its series,
        // so the client downloads those and nothing else.
        responseBody = keepSeries(responseBody, grant.seriesUids());
        responseHeaders.remove(HttpHeaders.CONTENT_LENGTH);
      }

      return ResponseEntity.status(response.getStatusCode())
          .headers(responseHeaders)
          .body(responseBody);

    } catch (Exception e) {
      log.error("DICOMweb proxy error for path {}: {}", path, e.getMessage());
      return ResponseEntity.status(502).build();
    }
  }

  /** Audit trail of every DICOM write made through a login session. */
  private void recordStow(HttpServletRequest request, String studyUid, boolean ok) {
    var auth = SecurityContextHolder.getContext().getAuthentication();
    UUID userId = auth != null && auth.getPrincipal() instanceof UUID id ? id : null;
    auditService.log(
        "DICOM_STOW", ok ? "SUCCESS" : "FAILURE", userId, "study", studyUid,
        ClientInfo.ip(request), ClientInfo.userAgent(request));
  }

  private static DicomWebTokenGrant currentTokenGrant() {
    var auth = SecurityContextHolder.getContext().getAuthentication();
    return auth != null && auth.getDetails() instanceof DicomWebTokenGrant g ? g : null;
  }

  /** Keeps only the QIDO-RS series entries whose SeriesInstanceUID (0020000E) is allowed. */
  static byte[] keepSeries(byte[] qidoJson, Set<String> allowed) {
    try {
      JsonNode root = JSON.readTree(qidoJson);
      if (!root.isArray()) {
        return qidoJson;
      }
      ArrayNode kept = JSON.createArrayNode();
      for (JsonNode series : root) {
        JsonNode uid = series.path("0020000E").path("Value").path(0);
        if (uid.isString() && allowed.contains(uid.asString())) {
          kept.add(series);
        }
      }
      return JSON.writeValueAsBytes(kept);
    } catch (JacksonException e) {
      // Never leak other series on a parse problem: answer with an empty list.
      log.warn("Could not filter QIDO series list: {}", e.getMessage());
      return "[]".getBytes(java.nio.charset.StandardCharsets.UTF_8);
    }
  }

  /**
   * Orthanc embeds the transfer-syntax inside the quoted type parameter:
   *   multipart/related; type="application/octet-stream; transfer-syntax=X"; boundary=B
   * DICOMweb PS3.18 requires the transfer-syntax at the top level:
   *   multipart/related; type="application/octet-stream"; transfer-syntax=X; boundary=B
   * Move it so Cornerstone3D's multipart parser can match the type correctly.
   */
  static String normalizeDicomwebContentType(String ct) {
    if (ct == null) return ct;
    // Match: type="application/octet-stream; transfer-syntax=<UID>"
    java.util.regex.Pattern p = java.util.regex.Pattern.compile(
        "type=\"(application/octet-stream)\\s*;\\s*transfer-syntax=([^\"]+)\"",
        java.util.regex.Pattern.CASE_INSENSITIVE);
    java.util.regex.Matcher m = p.matcher(ct);
    if (!m.find()) return ct;
    String ts = m.group(2).trim();
    // Rewrite: move transfer-syntax to top-level
    String rewritten = m.replaceFirst("type=\"$1\"");
    // Insert transfer-syntax before the boundary parameter (or at the end)
    int boundaryIdx = rewritten.toLowerCase().indexOf("boundary=");
    if (boundaryIdx > 0) {
      return rewritten.substring(0, boundaryIdx) + "transfer-syntax=" + ts + "; " + rewritten.substring(boundaryIdx);
    }
    return rewritten + "; transfer-syntax=" + ts;
  }
}
