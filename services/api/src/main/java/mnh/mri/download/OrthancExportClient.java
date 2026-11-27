package mnh.mri.download;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.web.client.RestTemplateBuilder;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestTemplate;

/**
 * Orthanc calls for bulk export: whole-study archives and per-instance anonymisation.
 * Separate from {@code OrthancClient} because these calls move gigabytes and need
 * long timeouts and streaming instead of buffered JSON.
 */
@Component
public class OrthancExportClient {

  private static final ParameterizedTypeReference<List<Map<String, Object>>> LIST_OF_MAPS =
      new ParameterizedTypeReference<>() {};
  private static final ParameterizedTypeReference<Map<String, Object>> MAP =
      new ParameterizedTypeReference<>() {};

  private final RestTemplate rest;
  private final String baseUrl;

  public OrthancExportClient(
      RestTemplateBuilder builder,
      @Value("${orthanc.base-url:http://orthanc:8042}") String baseUrl,
      @Value("${orthanc.username:orthanc}") String username,
      @Value("${orthanc.password:}") String password) {
    this.baseUrl = baseUrl;
    this.rest = builder
        .basicAuthentication(username, password)
        .setConnectTimeout(Duration.ofSeconds(15))
        .setReadTimeout(Duration.ofMinutes(15))   // Orthanc may compress a large study before the first byte
        .build();
  }

  /**
   * Streams the study as a ZIP straight from Orthanc to {@code out}.
   *
   * @param dicomDir {@code true} for a DICOMDIR media layout (CD/USB for other viewers),
   *                 {@code false} for a plain Patient/Study/Series folder tree
   */
  public void streamStudyArchive(String orthancStudyId, boolean dicomDir, OutputStream out) throws IOException {
    readStudyArchive(orthancStudyId, dicomDir, in -> in.transferTo(out));
  }

  /** Reads a streamed archive body; may throw unchecked exceptions, which propagate unchanged. */
  @FunctionalInterface
  public interface ArchiveReader {
    void read(InputStream zip) throws IOException;
  }

  /**
   * Hands the study ZIP from Orthanc to {@code reader} as a stream, without buffering it.
   * Same archive as {@link #streamStudyArchive}; used when the caller unpacks it (disc burning).
   */
  public void readStudyArchive(String orthancStudyId, boolean dicomDir, ArchiveReader reader) throws IOException {
    String url = baseUrl + "/studies/" + orthancStudyId + (dicomDir ? "/media" : "/archive");
    try {
      rest.execute(url, HttpMethod.GET, null, response -> {
        reader.read(response.getBody());
        return null;
      });
    } catch (RestClientException e) {
      throw new IOException("Orthanc archive failed for study " + orthancStudyId + ": " + e.getMessage(), e);
    }
  }

  /** Instance count and total uncompressed DICOM size of a study, as Orthanc reports them. */
  public record StudyStatistics(long instanceCount, long uncompressedBytes) {}

  public StudyStatistics studyStatistics(String orthancStudyId) {
    Map<String, Object> stats = rest.exchange(baseUrl + "/studies/" + orthancStudyId + "/statistics",
        HttpMethod.GET, null, MAP).getBody();
    if (stats == null) {
      throw new IllegalStateException("Orthanc returned no statistics for study " + orthancStudyId);
    }
    // Orthanc reports sizes as strings (64-bit values in JSON)
    return new StudyStatistics(asLong(stats.get("CountInstances")), asLong(stats.get("UncompressedSize")));
  }

  private static long asLong(Object value) {
    return value == null ? 0 : Long.parseLong(value.toString());
  }

  /** Series of a study with their main tags ({@code ID}, {@code MainDicomTags}, {@code Instances}). */
  public List<Map<String, Object>> listSeries(String orthancStudyId) {
    return rest.exchange(baseUrl + "/studies/" + orthancStudyId + "/series",
        HttpMethod.GET, null, LIST_OF_MAPS).getBody();
  }

  /** Tags shared by every instance of a series, as {@code name → value} (simplified form). */
  public Map<String, Object> sharedTags(String orthancSeriesId) {
    return rest.exchange(baseUrl + "/series/" + orthancSeriesId + "/shared-tags?simplify",
        HttpMethod.GET, null, MAP).getBody();
  }

  /**
   * Returns a de-identified copy of one instance (Orthanc's DICOM PS3.15 basic profile
   * plus {@code modification}). Orthanc does not store the copy — nothing is added to the PACS.
   */
  public byte[] anonymizeInstance(String orthancInstanceId, Map<String, Object> modification) {
    HttpHeaders headers = new HttpHeaders();
    headers.setContentType(MediaType.APPLICATION_JSON);
    return rest.exchange(baseUrl + "/instances/" + orthancInstanceId + "/anonymize",
        HttpMethod.POST, new HttpEntity<>(modification, headers), byte[].class).getBody();
  }
}
