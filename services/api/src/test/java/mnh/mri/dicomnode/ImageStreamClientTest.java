package mnh.mri.dicomnode;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class ImageStreamClientTest {

  private static final ImageStreamClient.ObjectRef REF = new ImageStreamClient.ObjectRef("1.2", "1.2.1", "1.2.1.1");

  private final List<String> requested = new CopyOnWriteArrayList<>();
  private HttpServer server;
  private String host;
  private int port;

  @TempDir
  private Path dir;

  @BeforeEach
  void start() throws IOException {
    server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
    server.createContext("/", exchange -> {
      requested.add(exchange.getRequestURI().getRawPath());
      if (exchange.getRequestURI().getRawPath().endsWith("/MOVED")) {
        exchange.getResponseHeaders().set("Location", "/elsewhere");
        exchange.sendResponseHeaders(302, -1);
        exchange.close();
        return;
      }
      exchange.sendResponseHeaders(200, 0);
      try (var out = exchange.getResponseBody()) {
        out.write(new byte[4096]);
      }
    });
    server.start();
    host = server.getAddress().getHostString();
    port = server.getAddress().getPort();
  }

  @AfterEach
  void stop() {
    server.stop(0);
  }

  @Test
  void writesTheObjectToTheFile() throws IOException {
    ImageStreamClient client = new ImageStreamClient();
    Path file = dir.resolve("object.dcm");

    client.fetch(host, port, "SERVERAE", REF, file);

    assertThat(Files.size(file)).isEqualTo(4096);
    client.close();
  }

  @Test
  void refusesAnObjectOverTheSizeLimit() throws IOException {
    ImageStreamClient client = new ImageStreamClient(1000);

    assertThatThrownBy(() -> client.fetch(host, port, "SERVERAE", REF, dir.resolve("big.dcm")))
        .isInstanceOf(IOException.class).hasMessageContaining("limit");
    client.close();
  }

  @Test
  void aServerCannotSendThePlatformElsewhere() throws IOException {
    ImageStreamClient client = new ImageStreamClient();

    assertThatThrownBy(() -> client.fetch(host, port, "MOVED", REF, dir.resolve("moved.dcm")))
        .isInstanceOf(IOException.class).hasMessageContaining("302");
    assertThat(requested).containsExactly("/wado/MOVED");
    client.close();
  }

  @Test
  void theSettingsOfANodeCannotChangeTheShapeOfTheAddress() {
    assertThat(ImageStreamClient.uri("10.0.0.5", 1000, "A E/?x", REF).toString())
        .startsWith("http://10.0.0.5:1000/wado/A%20E%2F%3Fx?requesttype=WADO&");
    assertThat(ImageStreamClient.uri("fe80::1", 1000, "AE", REF).getAuthority()).isEqualTo("[fe80::1]:1000");
    for (String host : new String[] {null, "", "evil.example/path", "user@evil.example", "a b"}) {
      assertThatThrownBy(() -> ImageStreamClient.uri(host, 1000, "AE", REF))
          .isInstanceOf(IllegalArgumentException.class);
    }
  }
}
