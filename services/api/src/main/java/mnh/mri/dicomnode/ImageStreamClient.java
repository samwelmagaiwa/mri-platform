package mnh.mri.dicomnode;

import jakarta.annotation.PreDestroy;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URI;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.regex.Pattern;
import org.apache.hc.client5.http.classic.methods.HttpGet;
import org.apache.hc.client5.http.config.ConnectionConfig;
import org.apache.hc.client5.http.impl.classic.CloseableHttpClient;
import org.apache.hc.client5.http.impl.classic.HttpClients;
import org.apache.hc.client5.http.impl.io.PoolingHttpClientConnectionManagerBuilder;
import org.apache.hc.core5.util.Timeout;
import org.springframework.stereotype.Component;

/**
 * Reads one DICOM object from a server's image streaming service (ClearCanvas: WADO, port 1000), which is how its own
 * workstations get images. Unlike C-MOVE, the server needs no record of us.
 *
 * <p>Only hosts an administrator registered as DICOM nodes are contacted; redirects are not followed, so such a server
 * cannot point the platform somewhere else.
 */
@Component
public class ImageStreamClient {

  /** Far above any single image or multi-frame object; stops a faulty server filling the disk. */
  static final long MAX_OBJECT_BYTES = 1L << 30;

  private static final Pattern HOST = Pattern.compile("[A-Za-z0-9.:-]{1,253}");

  /** One object of one study. */
  public record ObjectRef(String studyUid, String seriesUid, String objectUid) {}

  private final CloseableHttpClient http;
  private final long maxBytes;

  public ImageStreamClient() {
    this(MAX_OBJECT_BYTES);
  }

  ImageStreamClient(long maxBytes) {
    this.maxBytes = maxBytes;
    this.http = HttpClients.custom()
        .disableRedirectHandling()
        .setConnectionManager(PoolingHttpClientConnectionManagerBuilder.create()
            // Room for every read that may be running at once; the default allows only five per server.
            .setMaxConnPerRoute(StreamRetrievalService.MAX_READS_AT_ONCE)
            .setMaxConnTotal(4 * StreamRetrievalService.MAX_READS_AT_ONCE)
            .setDefaultConnectionConfig(ConnectionConfig.custom()
                .setConnectTimeout(Timeout.ofSeconds(5))
                // Longest silence while reading, so a stalled server cannot hold a fetch for ever.
                .setSocketTimeout(Timeout.ofSeconds(60))
                .build())
            .build())
        .build();
  }

  @PreDestroy
  void close() throws IOException {
    http.close();
  }

  /** Writes the object, as a DICOM file, to {@code target}. */
  public void fetch(String host, int port, String aet, ObjectRef ref, Path target) throws IOException {
    HttpGet request = new HttpGet(uri(host, port, aet, ref));
    http.execute(request, response -> {
      if (response.getCode() != 200) {
        throw new IOException("the image server answered HTTP " + response.getCode());
      }
      if (response.getEntity() == null) {
        throw new IOException("the image server sent nothing");
      }
      try (InputStream body = response.getEntity().getContent()) {
        if (!copy(body, target)) {
          // Drop the connection: closing it politely would first read all the rest.
          request.cancel();
          throw new IOException("the image server sent an object larger than the limit");
        }
      }
      return null;
    });
  }

  static URI uri(String host, int port, String aet, ObjectRef ref) {
    if (host == null || !HOST.matcher(host).matches()) {
      throw new IllegalArgumentException("Not a host name or address");
    }
    String authority = host.contains(":") ? "[" + host + "]" : host;
    return URI.create("http://" + authority + ":" + port + "/wado/" + encode(aet)
        + "?requesttype=WADO&studyUID=" + encode(ref.studyUid())
        + "&seriesUID=" + encode(ref.seriesUid())
        + "&objectUID=" + encode(ref.objectUid())
        + "&contentType=application%2Fdicom");
  }

  private static String encode(String value) {
    return URLEncoder.encode(value, StandardCharsets.UTF_8).replace("+", "%20");
  }

  /** Copies the body to {@code target}; false when it is over the limit. */
  private boolean copy(InputStream body, Path target) throws IOException {
    try (OutputStream out = Files.newOutputStream(target)) {
      byte[] buffer = new byte[64 * 1024];
      long total = 0;
      for (int read = body.read(buffer); read != -1; read = body.read(buffer)) {
        total += read;
        if (total > maxBytes) {
          return false;
        }
        out.write(buffer, 0, read);
      }
      return true;
    }
  }
}
