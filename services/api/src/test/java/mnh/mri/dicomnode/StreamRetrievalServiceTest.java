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
import static org.mockito.Mockito.times;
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
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Queue;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executor;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.IntStream;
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
  /** What the stub sends for an object, by its UID: "study object", or nothing at all for an error. */
  private final Map<String, String> objects = new ConcurrentHashMap<>();
  private final List<Path> files = new CopyOnWriteArrayList<>();
  /** Requests the stub is answering at this moment, and the most there ever were. */
  private final AtomicInteger inFlight = new AtomicInteger();
  private final AtomicInteger mostInFlight = new AtomicInteger();
  /** What the stub does before answering for an object. */
  private volatile Serving serving = uid -> { };
  private final ExecutorService serverThreads = Executors.newCachedThreadPool();
  private final OrthancClient orthanc = mock(OrthancClient.class);
  private final AuditService audit = mock(AuditService.class);
  private final RemoteCopyStore copies = mock(RemoteCopyStore.class);
  private final DicomNodeMetadataRepository nodes = mock(DicomNodeMetadataRepository.class);
  private final UUID user = UUID.randomUUID();
  private HttpServer server;
  private StreamRetrievalService.Source source;
  private ImageStreamClient images;

  private interface Serving {
    void before(String uid) throws Exception;
  }

  @BeforeEach
  void start() throws IOException {
    server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
    server.createContext("/", exchange -> {
      asked.add(exchange.getRequestURI().toString());
      String query = exchange.getRequestURI().getQuery();
      String uid = query.replaceAll(".*objectUID=([0-9.]+).*", "$1");
      String study = query.replaceAll(".*studyUID=([0-9.]+).*", "$1");
      mostInFlight.accumulateAndGet(inFlight.incrementAndGet(), Math::max);
      try {
        serving.before(uid);
      } catch (Exception e) {
        throw new IOException(e);
      } finally {
        inFlight.decrementAndGet();
      }
      String object = objects.get(uid);
      byte[] body = object == null
          ? new byte[0] : object.replace("{study}", study).getBytes(StandardCharsets.UTF_8);
      exchange.sendResponseHeaders(object == null ? 400 : 200, body.length == 0 ? -1 : body.length);
      try (var out = exchange.getResponseBody()) {
        out.write(body);
      }
    });
    server.setExecutor(serverThreads);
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
      objects.put(uid, "{study} " + uid);
    }

    // Our PACS files each image under its own UID and reports the tags found in it.
    Map<String, Map<String, Object>> stored = new ConcurrentHashMap<>();
    when(orthanc.storeInstance(any(Path.class))).thenAnswer(call -> {
      Path file = call.getArgument(0);
      files.add(file);
      String[] parts = Files.readString(file).split(" ");
      // The same object UIDs under another study are other instances.
      String id = STUDY.equals(parts[0]) || "9.9.9".equals(parts[0]) ? "id-" + parts[1] : "id-" + parts[0] + "-" + parts[1];
      stored.put(id, Map.of("StudyInstanceUID", parts[0], "SOPInstanceUID", parts[1]));
      return new OrthancClient.StoredInstance(id, false);
    });
    when(orthanc.instanceTags(anyString())).thenAnswer(call -> stored.get(call.<String>getArgument(0)));
  }

  @AfterEach
  void stop() throws IOException {
    server.stop(0);
    serverThreads.shutdownNow();
    images.close();
  }

  /** One read at a time, so that what happens happens in a known order. */
  private StreamRetrievalService service(Executor executor) {
    return service(executor, 1);
  }

  private StreamRetrievalService service(Executor executor, int readsAtOnce) {
    return new StreamRetrievalService(orthanc, images, audit, copies, nodes, executor, readsAtOnce);
  }

  /** One series of {@code count} images, 1.2.3.1.1 onwards. */
  private void seriesOf(int count) {
    List<String> uids = IntStream.rangeClosed(1, count).mapToObj(i -> "1.2.3.1." + i).toList();
    uids.forEach(uid -> objects.put(uid, "{study} " + uid));
    when(orthanc.query(eq("CLV"), eq("Series"), anyMap()))
        .thenReturn(List.of(Map.of("SeriesInstanceUID", "1.2.3.1")));
    when(orthanc.query(eq("CLV"), eq("Instance"), anyMap()))
        .thenReturn(uids.stream().map(uid -> Map.<String, Object>of("SOPInstanceUID", uid)).toList());
  }

  private static Thread startThread(Runnable task) {
    Thread thread = new Thread(task);
    thread.start();
    return thread;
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
  void severalImagesAreReadAtOnce() {
    seriesOf(9);
    // Each answer waits for two more requests to arrive: reading one at a time would never get past this.
    CyclicBarrier threeTogether = new CyclicBarrier(3);
    serving = uid -> threeTogether.await(5, TimeUnit.SECONDS);
    StreamRetrievalService service = service(Runnable::run, 3);

    RetrieveJobDto job = service.status(service.start(source, STUDY, user).jobId()).orElseThrow();

    assertThat(job.state()).isEqualTo("Success");
    assertThat(job.progress()).isEqualTo(100);
    assertThat(mostInFlight).hasValue(3);
    assertThat(asked).hasSize(9);
    assertThat(files).hasSize(9).noneMatch(Files::exists);
    verify(copies, times(9)).addImage(eq(STUDY), anyString());
  }

  @Test
  void theLimitOnReadsHoldsAcrossStudies() {
    seriesOf(10);
    serving = uid -> Thread.sleep(30);
    StreamRetrievalService service = service(StreamRetrievalServiceTest::startThread, 2);

    String first = service.start(source, STUDY, user).jobId();
    String second = service.start(source, "1.2.4", user).jobId();

    assertThat(service.await(first, Duration.ofSeconds(20)).state()).isEqualTo("Success");
    assertThat(service.await(second, Duration.ofSeconds(20)).state()).isEqualTo("Success");
    assertThat(asked).hasSize(20);
    assertThat(mostInFlight).hasValue(2);
  }

  @Test
  void aFailureStopsTheRestAndRemovesWhatReadsStillRunningBrought() {
    seriesOf(6);
    objects.remove("1.2.3.1.1");
    CountDownLatch others = new CountDownLatch(2);
    serving = uid -> {
      if (uid.endsWith(".1")) {
        others.await(5, TimeUnit.SECONDS);
      } else {
        others.countDown();
        Thread.sleep(500); // still being read when the first one fails
      }
    };
    StreamRetrievalService service = service(Runnable::run, 3);

    RetrieveJobDto job = service.status(service.start(source, STUDY, user).jobId()).orElseThrow();

    assertThat(job.state()).isEqualTo("Failure");
    assertThat(asked).as("nothing more is asked for after the failure").hasSize(3);
    verify(orthanc).deleteInstance("id-1.2.3.1.2");
    verify(orthanc).deleteInstance("id-1.2.3.1.3");
    verify(copies, never()).completed(STUDY);
  }

  @Test
  void aLimitBelowOneStillReads() {
    StreamRetrievalService service = service(Runnable::run, 0);

    assertThat(service.status(service.start(source, STUDY, user).jobId()).orElseThrow().state()).isEqualTo("Success");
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
