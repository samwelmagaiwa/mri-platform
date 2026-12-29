package mnh.mri.webhook;

import static org.assertj.core.api.Assertions.assertThat;

import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.boot.restclient.RestTemplateBuilder;

/**
 * A study that holds its report SR besides its images, listed with the SR first: what is read from the study must
 * still be that of the images. The PACS is a local stub.
 */
class OrthancReportSeriesTest {

  private static HttpServer pacs;
  private static OrthancClient orthanc;

  @BeforeAll
  static void start() throws IOException {
    pacs = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
    String sr = "{\"ID\":\"sr\",\"MainDicomTags\":{\"Modality\":\"SR\"},\"Instances\":[\"i-sr\"]}";
    String mr = "{\"ID\":\"mr\",\"MainDicomTags\":{\"Modality\":\"MR\"},\"Instances\":[\"i-mr\"]}";
    Map<String, String> answers = Map.of(
        "/studies/st", "{\"MainDicomTags\":{\"StudyInstanceUID\":\"1.2.3\"},\"Series\":[\"sr\",\"mr\"]}",
        "/studies/st/series", "[" + sr + "," + mr + "]",
        "/series/sr", sr,
        "/series/mr", mr,
        "/instances/i-sr/simplified-tags", "{\"Modality\":\"SR\"}",
        "/instances/i-mr/simplified-tags", "{\"Modality\":\"MR\"}");
    pacs.createContext("/", exchange -> {
      String answer = answers.get(exchange.getRequestURI().getPath());
      byte[] body = (answer == null ? "{}" : answer).getBytes(StandardCharsets.UTF_8);
      exchange.getResponseHeaders().add("Content-Type", "application/json");
      exchange.sendResponseHeaders(answer == null ? 404 : 200, body.length);
      exchange.getResponseBody().write(body);
      exchange.close();
    });
    pacs.start();
    String url = "http://" + pacs.getAddress().getHostString() + ":" + pacs.getAddress().getPort();
    orthanc = new OrthancClient(new RestTemplateBuilder(), url, "", "");
  }

  @AfterAll
  static void stop() {
    orthanc.close();
    pacs.stop(0);
  }

  @Test
  void theStudysModalityIsThatOfItsImages() {
    var study = orthanc.fetchStudy("st");

    assertThat(study.modality()).isEqualTo("MR");
    assertThat(study.seriesCount()).isEqualTo(2);
  }

  @Test
  void theStudyValuesAreCopiedFromAnImage() {
    assertThat(orthanc.sampleInstanceTags("st")).containsEntry("Modality", "MR");
  }
}
