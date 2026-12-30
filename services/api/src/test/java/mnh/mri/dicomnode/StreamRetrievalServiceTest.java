package mnh.mri.dicomnode;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyMap;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Queue;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executor;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.TimeUnit;
import mnh.mri.audit.AuditService;
import mnh.mri.dicomnode.dto.RetrieveJobDto;
import mnh.mri.webhook.OrthancClient;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.InOrder;
import org.springframework.web.server.ResponseStatusException;

/** The image server is a local stub; our PACS is mocked. */
class StreamRetrievalServiceTest {

  private static final String STUDY = "1.2.3";

  private final List<String> asked = new CopyOnWriteArrayList<>();
  /** What the stub sends for an object, by its UID: "status" alone, or "study object". */
  private final Map<String, String> objects = new HashMap<>();
  private final List<Path> files = new ArrayList<>();
  private final OrthancClient orthanc = mock(OrthancClient.class);
  private final AuditService audit = mock(AuditService.class);
  private final RemoteCopyStore copies = mock(RemoteCopyStore.class);
  private final DicomNodeMetadataRepository nodes = mock(DicomNodeMetadataRepository.class);
  private final UUID user = UUID.randomUUID();
  private HttpServer server;
  private StreamRetrievalService.Source source;
  private ImageStreamClient images;

  @BeforeEach
  void start() throws IOException {
    server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
    server.createContext("/", exchange -> {
      asked.add(exchange.getRequestURI().toString());
      String uid = exchange.getRequestURI().getQuery().replaceAll(".*objectUID=([0-9.]+).*", "$1");
      String object = objects.get(uid);
      byte[] body = object == null ? new byte[0] : object.getBytes(StandardCharsets.UTF_8);
      exchange.sendResponseHeaders(object == null ? 400 : 200, body.length == 0 ? -1 : body.length);
      try (var out = exchange.getResponseBody()) {
        out.write(body);
      }
    });
    server.start();
    source = new StreamRetrievalService.Source(
        "CLV", server.getAddress().getHostString(), server.getAddress().getPort(), "SERVERAE");
    images = new ImageStreamClient();

    // Two series: two images in the first, one in the second.
    when(orthanc.query(eq("CLV"), eq("Series"), anyMap()))
        .thenReturn(List.of(Map.of("SeriesInstanceUID", "1.2.3.1"), Map.of("SeriesInstanceUID", "1.2.3.2")));
    when(orthanc.query(eq("CLV"), eq("Instance"), anyMap())).thenAnswer(call -> {
      Map<String, String> query = call.getArgument(2);
      return "1.2.3.1".equals(query.get("SeriesInstanceUID"))
          ? List.of(Map.of("SOPInstanceUID", "1.2.3.1.1"), Map.of("SOPInstanceUID", "1.2.3.1.2"))
          : List.of(Map.of("SOPInstanceUID", "1.2.3.2.1"));
    });
    for (String uid : List.of("1.2.3.1.1", "1.2.3.1.2", "1.2.3.2.1")) {
      objects.put(uid, STUDY + " " + uid);
    }

    // Our PACS files each image under its own UID and reports the tags found in it.
    Map<String, Map<String, Object>> stored = new HashMap<>();
    when(orthanc.storeInstance(any(Path.class))).thenAnswer(call -> {
      Path file = call.getArgument(0);
      files.add(file);
      String[] parts = Files.readString(file).split(" ");
      stored.put("id-" + parts[1], Map.of("StudyInstanceUID", parts[0], "SOPInstanceUID", parts[1]));
      return new OrthancClient.StoredInstance("id-" + parts[1], false);
    });
    when(orthanc.instanceTags(anyString())).thenAnswer(call -> stored.get(call.<String>getArgument(0)));
  }

  @AfterEach
  void stop() throws IOException {
    server.stop(0);
    images.close();
  }

  private StreamRetrievalService service(Executor executor) {
    return new StreamRetrievalService(orthanc, images, audit, copies, nodes, executor);
  }

  private RetrieveJobDto fetched() {
    StreamRetrievalService service = service(Runnable::run);
    String jobId = service.start(source, STUDY, user).jobId();
    return service.status(jobId).orElseThrow();
  }

  @Test
  void everyImageOfEverySeriesIsReadAndStored() {
    RetrieveJobDto job = fetched();

    assertThat(job.state()).isEqualTo("Success");
    assertThat(job.progress()).isEqualTo(100);
    assertThat(job.error()).isNull();
    assertThat(job.streamed()).isTrue();
    assertThat(job.jobId()).startsWith(StreamRetrievalService.JOB_PREFIX).matches("[A-Za-z0-9-]{1,64}");
    assertThat(asked).hasSize(3).first().isEqualTo("/wado/SERVERAE?requesttype=WADO&studyUID=1.2.3"
        + "&seriesUID=1.2.3.1&objectUID=1.2.3.1.1&contentType=application%2Fdicom");
    assertThat(files).hasSize(3).noneMatch(Files::exists);
    verify(orthanc, never()).deleteInstance(anyString());
    InOrder order = inOrder(copies);
    order.verify(copies).begin(STUDY, "CLV");
    order.verify(copies).addImage(STUDY, "id-1.2.3.1.1");
    order.verify(copies).addImage(STUDY, "id-1.2.3.1.2");
    order.verify(copies).addImage(STUDY, "id-1.2.3.2.1");
    order.verify(copies).completed(STUDY);
  }

  @Test
  void aStudyThatCannotBeReadWholeIsNotKept() {
    objects.remove("1.2.3.2.1");

    RetrieveJobDto job = fetched();

    assertThat(job.state()).isEqualTo("Failure");
    assertThat(job.error()).contains("CLV").contains("nothing was kept");
    verify(orthanc).deleteInstance("id-1.2.3.1.1");
    verify(orthanc).deleteInstance("id-1.2.3.1.2");
    verify(copies).removeImage(STUDY, "id-1.2.3.1.1");
    verify(copies, never()).completed(STUDY);
    verify(audit).log("DICOM_REMOTE_RETRIEVE", "FAILURE", user, "dicom_node", "CLV:1.2.3", null, null);
  }

  @Test
  void aCopyThatWasWholeStaysWholeWhenFetchingItAgainFails() {
    when(copies.find(STUDY)).thenReturn(Optional.of(new RemoteCopyStore.Copy("CLV", true)));
    objects.remove("1.2.3.1.1");

    assertThat(fetched().state()).isEqualTo("Failure");

    verify(copies).completed(STUDY);
  }

  @Test
  void anImageOfAnotherStudyIsThrownOut() {
    objects.put("1.2.3.1.2", "9.9.9 1.2.3.1.2");

    RetrieveJobDto job = fetched();

    assertThat(job.state()).isEqualTo("Failure");
    assertThat(job.error()).contains("different image");
    verify(orthanc).deleteInstance("id-1.2.3.1.1");
    verify(orthanc).deleteInstance("id-1.2.3.1.2");
    assertThat(files).noneMatch(Files::exists);
  }

  @Test
  void aRestartDuringAFetchLeavesNoHalfStudy() {
    StreamRetrievalService service = service(Runnable::run);
    when(orthanc.instanceTags("id-1.2.3.1.1")).thenAnswer(call -> {
      service.stop();
      return Map.of("StudyInstanceUID", STUDY, "SOPInstanceUID", "1.2.3.1.1");
    });

    RetrieveJobDto job = service.status(service.start(source, STUDY, user).jobId()).orElseThrow();

    assertThat(job.state()).isEqualTo("Failure");
    assertThat(job.error()).contains("restarting");
    assertThat(asked).hasSize(1);
    verify(orthanc).deleteInstance("id-1.2.3.1.1");
  }

  @Test
  void imagesWeAlreadyHeldAreNotRemovedWhenAFetchFails() {
    objects.remove("1.2.3.2.1");
    when(orthanc.storeInstance(any(Path.class))).thenReturn(new OrthancClient.StoredInstance("held", true));
    when(orthanc.instanceTags("held"))
        .thenReturn(Map.of("StudyInstanceUID", STUDY, "SOPInstanceUID", "1.2.3.1.1"),
            Map.of("StudyInstanceUID", STUDY, "SOPInstanceUID", "1.2.3.1.2"));

    assertThat(fetched().state()).isEqualTo("Failure");
    verify(orthanc, never()).deleteInstance(anyString());
    // Nor are they noted as brought here: they are never removed later either.
    verify(copies, never()).addImage(anyString(), anyString());
  }

  @Test
  void identifiersTheServerSendsAreCheckedBeforeUse() {
    when(orthanc.query(eq("CLV"), eq("Series"), anyMap()))
        .thenReturn(List.of(Map.of("SeriesInstanceUID", "1.2&studyUID=9")));

    assertThat(fetched().state()).isEqualTo("Failure");
    assertThat(asked).isEmpty();
  }

  @Test
  void aStudyWithNoImagesListedSaysSo() {
    when(orthanc.query(eq("CLV"), eq("Series"), anyMap())).thenReturn(List.of());

    assertThat(fetched().error()).contains("lists no images");
  }

  @Test
  void aStudyAlreadyBeingFetchedIsNotFetchedTwice() {
    Queue<Runnable> waiting = new ArrayDeque<>();
    StreamRetrievalService service = service(waiting::add);

    RetrieveJobDto first = service.start(source, STUDY, user);
    RetrieveJobDto second = service.start(source, STUDY, UUID.randomUUID());

    assertThat(second.jobId()).isEqualTo(first.jobId());
    assertThat(first.state()).isEqualTo("Pending");
    assertThat(waiting).hasSize(1);

    waiting.remove().run();
    assertThat(service.start(source, STUDY, user).jobId()).as("asked again once finished").isNotEqualTo(first.jobId());
  }

  @Test
  void aStudyBeingFetchedIsLeftAlone() throws Exception {
    CountDownLatch storing = new CountDownLatch(1);
    CountDownLatch carryOn = new CountDownLatch(1);
    when(orthanc.instanceTags("id-1.2.3.1.1")).thenAnswer(call -> {
      storing.countDown();
      carryOn.await(10, TimeUnit.SECONDS);
      return Map.of("StudyInstanceUID", STUDY, "SOPInstanceUID", "1.2.3.1.1");
    });
    StreamRetrievalService service = service(task -> new Thread(task).start());
    String jobId = service.start(source, STUDY, user).jobId();
    assertThat(storing.await(10, TimeUnit.SECONDS)).isTrue();
    List<String> ran = new ArrayList<>();

    service.unlessFetching(STUDY, () -> ran.add("during"));
    assertThat(service.await(jobId, Duration.ofMillis(50)).state()).isEqualTo("Running");
    carryOn.countDown();
    assertThat(service.await(jobId, Duration.ofSeconds(10)).state()).isEqualTo("Success");
    // The fetch lets go of the study just after it reports: give it that moment.
    for (int i = 0; i < 100 && ran.isEmpty(); i++) {
      service.unlessFetching(STUDY, () -> ran.add("after"));
      Thread.sleep(10);
    }

    assertThat(ran).containsExactly("after");
  }

  @Test
  void imagesAreReadFromANodeOnlyWhenItHasAStreamingPort() {
    DicomNodeMetadata clv = new DicomNodeMetadata();
    when(nodes.findById("CLV")).thenReturn(Optional.of(clv));
    when(orthanc.getModality("CLV")).thenReturn(Map.of("AET", "SERVERAE", "Host", "10.0.0.5", "Port", 104));
    StreamRetrievalService service = service(Runnable::run);

    assertThat(service.source("CLV")).isEmpty();
    clv.setStreamPort(1000);
    assertThat(service.source("CLV")).contains(new StreamRetrievalService.Source("CLV", "10.0.0.5", 1000, "SERVERAE"));
    assertThat(service.source("GONE")).isEmpty();
  }

  @Test
  void aFullQueueIsRefused() {
    StreamRetrievalService service = service(task -> {
      throw new RejectedExecutionException();
    });

    assertThatThrownBy(() -> service.start(source, STUDY, user))
        .isInstanceOf(ResponseStatusException.class).hasMessageContaining("429");
  }
}
