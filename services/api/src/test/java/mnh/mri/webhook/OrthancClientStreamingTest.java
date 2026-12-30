package mnh.mri.webhook;

import static org.assertj.core.api.Assertions.assertThat;

import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.restclient.RestTemplateBuilder;

/** The calls image streaming makes, as they go over the wire to Orthanc. */
class OrthancClientStreamingTest {

  private final List<String> requests = new CopyOnWriteArrayList<>();
  private HttpServer orthanc;
  private OrthancClient client;

  @TempDir
  private Path dir;

  @BeforeEach
  void start() throws IOException {
    orthanc = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
    orthanc.createContext("/", exchange -> {
      String path = exchange.getRequestURI().getRawPath();
      String sent = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
      requests.add(exchange.getRequestMethod() + " " + path + " "
          + exchange.getRequestHeaders().getFirst("Content-Type") + " " + sent);
      String body = switch (path) {
        case "/instances" -> "{\"ID\":\"abc\",\"Status\":\"" + (sent.equals("new") ? "Success" : "AlreadyStored") + "\"}";
        case "/instances/abc/simplified-tags" -> "{\"StudyInstanceUID\":\"1.2\"}";
        case "/modalities/CLV/query" -> "{\"ID\":\"q1\"}";
        case "/queries/q1/answers" -> "[{\"SOPInstanceUID\":\"1.2.3\"}]";
        default -> "{}";
      };
      byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
      exchange.getResponseHeaders().set("Content-Type", "application/json");
      exchange.sendResponseHeaders(200, bytes.length);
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
  void sendsTheFileAndSaysWhetherItWasAlreadyHeld() throws IOException {
    Path file = Files.writeString(dir.resolve("a.dcm"), "new");

    assertThat(client.storeInstance(file)).isEqualTo(new OrthancClient.StoredInstance("abc", false));
    assertThat(requests).containsExactly("POST /instances application/dicom new");

    Files.writeString(file, "again");
    assertThat(client.storeInstance(file).alreadyHeld()).isTrue();
  }

  @Test
  void readsTheTagsOfAnInstance() {
    assertThat(client.instanceTags("abc")).containsEntry("StudyInstanceUID", "1.2");
  }

  @Test
  void searchesAtTheLevelAskedFor() {
    assertThat(client.query("CLV", "Instance", Map.of("SOPInstanceUID", "")))
        .containsExactly(Map.of("SOPInstanceUID", "1.2.3"));
    assertThat(requests.getFirst()).startsWith("POST /modalities/CLV/query application/json")
        .contains("\"Level\":\"Instance\"");
  }
}
