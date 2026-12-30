package mnh.mri.webhook;

import static org.assertj.core.api.Assertions.assertThat;

import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.restclient.RestTemplateBuilder;

/**
 * Reading a DICOM node from Orthanc. {@code /modalities/{name}} only lists what can be done with the node; its
 * settings are under {@code /configuration}. The stub answers as Orthanc does.
 */
class OrthancClientModalityTest {

  private final List<String> requested = new CopyOnWriteArrayList<>();
  private HttpServer orthanc;
  private OrthancClient client;

  @BeforeEach
  void start() throws IOException {
    orthanc = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
    orthanc.createContext("/", exchange -> {
      String path = exchange.getRequestURI().getRawPath();
      requested.add(path);
      String body = switch (path) {
        case "/modalities/CLV" -> "[\"configuration\",\"echo\",\"find\",\"move\",\"store\"]";
        case "/modalities/CLV/configuration" ->
            "{\"AET\":\"SERVERAE\",\"Host\":\"10.0.0.5\",\"Port\":104,\"AllowFind\":true,\"AllowMove\":true}";
        default -> null;
      };
      byte[] bytes = (body == null ? "{}" : body).getBytes(StandardCharsets.UTF_8);
      exchange.getResponseHeaders().set("Content-Type", "application/json");
      exchange.sendResponseHeaders(body == null ? 404 : 200, bytes.length);
      try (var out = exchange.getResponseBody()) {
        out.write(bytes);
      }
    });
    orthanc.start();
    String url = "http://" + orthanc.getAddress().getHostString() + ":" + orthanc.getAddress().getPort();
    client = new OrthancClient(new RestTemplateBuilder(), url, "user", "test-only");
  }

  @AfterEach
  void stop() {
    orthanc.stop(0);
  }

  @Test
  void readsTheSettingsOfARegisteredNode() {
    assertThat(client.getModality("CLV"))
        .containsEntry("AET", "SERVERAE")
        .containsEntry("Host", "10.0.0.5")
        .containsEntry("Port", 104);
  }

  @Test
  void anUnknownNodeHasNoSettings() {
    assertThat(client.getModality("NOPE")).isEmpty();
  }

  @Test
  void aNameCannotChangeWhichOrthancAddressIsRead() {
    client.getModality("CLV?expand#x");

    assertThat(requested).containsExactly("/modalities/CLV%3Fexpand%23x/configuration");
  }
}
