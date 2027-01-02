package mnh.mri.dicomnode;

import jakarta.annotation.PreDestroy;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Queue;
import java.util.UUID;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.Callable;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Executor;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.Semaphore;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.concurrent.locks.Lock;
import java.util.concurrent.locks.ReentrantLock;
import java.util.stream.Stream;
import java.util.regex.Pattern;
import mnh.mri.audit.AuditService;
import mnh.mri.dicomnode.dto.RetrieveJobDto;
import mnh.mri.webhook.OrthancClient;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/**
 * Brings a study here over a server's image streaming service: its images are listed with C-FIND, read a few at a time and
 * stored in our PACS as a temporary copy ({@link RemoteCopyService}). A study arrives whole or not at all, so nobody reads
 * one with images missing.
 *
 * <p>Jobs are held in memory: after a restart an unfinished fetch is simply asked for again.
 */
@Service
public class StreamRetrievalService {

  private static final Logger log = LoggerFactory.getLogger(StreamRetrievalService.class);
  private static final Pattern UID = Pattern.compile("[0-9.]{1,64}");
  private static final Duration KEEP_FINISHED = Duration.ofHours(1);
  static final String JOB_PREFIX = "stream-";
  private static final int STUDIES_AT_ONCE = 2;
  /** The most images that can be set to be read at once: the image server is the hospital's archive, in use all day. */
  static final int MAX_READS_AT_ONCE = 8;
  private static final String RESTARTING = "The platform is restarting; ask for the study again in a moment";

  /** Where to read from: a registered node with image streaming. */
  public record Source(String node, String host, int port, String aet) {}

  private static final class Job {
    private final String id = JOB_PREFIX + UUID.randomUUID();
    private final String study;
    private final CompletableFuture<Void> done = new CompletableFuture<>();
    private volatile String state = "Pending";
    private volatile int progress;
    private volatile String error;
    private volatile Instant finishedAt;

    private Job(String study) {
      this.study = study;
    }

    private void finish(String state, String error) {
      this.error = error;
      this.finishedAt = Instant.now();
      this.state = state;
      done.complete(null);
    }

    private synchronized void reached(int percent) {
      progress = Math.max(progress, percent);
    }

    private RetrieveJobDto dto() {
      return new RetrieveJobDto(id, state, progress, error, true);
    }
  }

  /** A reason that can be shown to the person who asked. */
  private static final class FetchFailed extends RuntimeException {
    private FetchFailed(String message) {
      super(message);
    }
  }

  private final OrthancClient orthanc;
  private final ImageStreamClient images;
  private final AuditService audit;
  private final RemoteCopyStore copies;
  private final DicomNodeMetadataRepository nodes;
  private final Executor executor;
  private final int readsAtOnce;
  /** Images being read from image servers, all studies together. Fair, so a small study is not stuck behind a big one. */
  private final Semaphore reading;
  private final ExecutorService readers;
  /** A fetch and the removal of the same study never run at once. */
  private final Lock[] locks = Stream.generate(ReentrantLock::new).limit(64).toArray(Lock[]::new);
  private final Map<String, Job> jobs = new ConcurrentHashMap<>();
  private volatile boolean stopping;

  @Autowired
  public StreamRetrievalService(OrthancClient orthanc, ImageStreamClient images, AuditService audit,
      RemoteCopyStore copies, DicomNodeMetadataRepository nodes,
      @Value("${dicom.image-stream.parallel:4}") int readsAtOnce) {
    // Two studies at a time and a short queue: enough for a reading room, gentle on the server being read.
    this(orthanc, images, audit, copies, nodes, new ThreadPoolExecutor(STUDIES_AT_ONCE, STUDIES_AT_ONCE, 0,
        TimeUnit.SECONDS, new ArrayBlockingQueue<>(20)), readsAtOnce);
  }

  StreamRetrievalService(OrthancClient orthanc, ImageStreamClient images, AuditService audit, RemoteCopyStore copies,
      DicomNodeMetadataRepository nodes, Executor executor, int readsAtOnce) {
    this.orthanc = orthanc;
    this.images = images;
    this.audit = audit;
    this.copies = copies;
    this.nodes = nodes;
    this.executor = executor;
    this.readsAtOnce = Math.clamp(readsAtOnce, 1, MAX_READS_AT_ONCE);
    this.reading = new Semaphore(this.readsAtOnce, true);
    this.readers = Executors.newFixedThreadPool(STUDIES_AT_ONCE * this.readsAtOnce,
        Thread.ofPlatform().name("image-stream-", 0).daemon().factory());
  }

  /**
   * On a restart (a deployment, say) a running fetch gives up and removes what it has stored, so that no half study is
   * left behind. No interrupt: the removal itself has to get through.
   */
  @PreDestroy
  void stop() {
    stopping = true;
    if (executor instanceof ExecutorService service) {
      service.shutdown();
      try {
        // A container is given ten seconds to stop.
        service.awaitTermination(8, TimeUnit.SECONDS);
      } catch (InterruptedException e) {
        Thread.currentThread().interrupt();
      }
    }
    readers.shutdown();
  }

  /** Starts fetching a study, or answers with the job already fetching it. */
  public synchronized RetrieveJobDto start(Source source, String studyUid, UUID userId) {
    Instant expired = Instant.now().minus(KEEP_FINISHED);
    jobs.values().removeIf(job -> job.finishedAt != null && job.finishedAt.isBefore(expired));
    for (Job job : jobs.values()) {
      if (job.finishedAt == null && job.study.equals(studyUid)) {
        return job.dto();
      }
    }
    Job job = new Job(studyUid);
    jobs.put(job.id, job);
    try {
      executor.execute(() -> run(job, source, studyUid, userId));
    } catch (RejectedExecutionException e) {
      jobs.remove(job.id);
      throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS,
          "Too many studies are being fetched; try again shortly");
    }
    return job.dto();
  }

  public Optional<RetrieveJobDto> status(String jobId) {
    return Optional.ofNullable(jobs.get(jobId)).map(Job::dto);
  }

  /** The job once it has finished, or as it stands when {@code patience} runs out. */
  public RetrieveJobDto await(String jobId, Duration patience) {
    Job job = jobs.get(jobId);
    try {
      job.done.get(patience.toMillis(), TimeUnit.MILLISECONDS);
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
    } catch (ExecutionException | TimeoutException e) {
      log.debug("Still fetching after {}", patience);
    }
    return job.dto();
  }

  /** Where to read a node's images from; empty when it has no image streaming. */
  public Optional<Source> source(String node) {
    Integer port = nodes.findById(node).map(DicomNodeMetadata::getStreamPort).orElse(null);
    if (port == null) {
      return Optional.empty();
    }
    Map<String, Object> cfg = orthanc.getModality(node);
    return cfg.isEmpty() ? Optional.empty()
        : Optional.of(new Source(node, String.valueOf(cfg.get("Host")), port, String.valueOf(cfg.get("AET"))));
  }

  /** Runs {@code task} only when the study is not being fetched, and keeps a fetch of it waiting meanwhile. */
  void unlessFetching(String studyUid, Runnable task) {
    Lock lock = lockFor(studyUid);
    if (lock.tryLock()) {
      try {
        task.run();
      } finally {
        lock.unlock();
      }
    }
  }

  private Lock lockFor(String studyUid) {
    return locks[Math.floorMod(studyUid.hashCode(), locks.length)];
  }

  private void run(Job job, Source source, String studyUid, UUID userId) {
    Lock lock = lockFor(studyUid);
    lock.lock();
    try {
      copy(job, source, studyUid, userId);
    } finally {
      lock.unlock();
    }
  }

  private void copy(Job job, Source source, String studyUid, UUID userId) {
    job.state = "Running";
    Instant began = Instant.now();
    Queue<String> added = new ConcurrentLinkedQueue<>();
    boolean wasComplete = false;
    try {
      List<ImageStreamClient.ObjectRef> objects = list(source.node(), studyUid).stream().distinct().toList();
      if (objects.isEmpty()) {
        throw new FetchFailed("The image server lists no images for this study");
      }
      wasComplete = copies.find(studyUid).map(RemoteCopyStore.Copy::complete).orElse(false);
      copies.begin(studyUid, source.node());
      fetchAll(job, source, objects, added);
      copies.completed(studyUid);
      job.finish("Success", null);
      log.info("Study fetched from {} by image streaming: {} images in {} ms, up to {} at a time",
          source.node(), objects.size(), Duration.between(began, Instant.now()).toMillis(), readsAtOnce);
    } catch (IOException | ExecutionException | InterruptedException | RuntimeException e) {
      if (e instanceof InterruptedException) {
        Thread.currentThread().interrupt();
      }
      log.warn("Image streaming from {} failed: {}", source.node(), e.getMessage());
      remove(studyUid, added);
      if (wasComplete) {
        copies.completed(studyUid); // only what this attempt brought is gone: all of it is still here
      }
      job.finish("Failure", e instanceof FetchFailed ? e.getMessage()
          : "The images could not be fetched from " + source.node() + "; nothing was kept");
      audit.log("DICOM_REMOTE_RETRIEVE", "FAILURE", userId, "dicom_node", source.node() + ":" + studyUid, null, null);
    }
  }

  private List<ImageStreamClient.ObjectRef> list(String node, String studyUid) {
    Map<String, String> seriesQuery = new LinkedHashMap<>();
    seriesQuery.put("StudyInstanceUID", studyUid);
    seriesQuery.put("SeriesInstanceUID", "");
    List<ImageStreamClient.ObjectRef> objects = new ArrayList<>();
    for (Map<String, Object> series : orthanc.query(node, "Series", seriesQuery)) {
      String seriesUid = uid(series.get("SeriesInstanceUID"));
      Map<String, String> imageQuery = new LinkedHashMap<>();
      imageQuery.put("StudyInstanceUID", studyUid);
      imageQuery.put("SeriesInstanceUID", seriesUid);
      imageQuery.put("SOPInstanceUID", "");
      for (Map<String, Object> image : orthanc.query(node, "Instance", imageQuery)) {
        objects.add(new ImageStreamClient.ObjectRef(studyUid, seriesUid, uid(image.get("SOPInstanceUID"))));
      }
    }
    return objects;
  }

  /**
   * Reads every object, several at a time. The first failure stops the rest, and is thrown only once no read is still
   * running, so that everything this attempt brought is known and can be removed.
   */
  private void fetchAll(Job job, Source source, List<ImageStreamClient.ObjectRef> objects, Collection<String> added)
      throws IOException, InterruptedException, ExecutionException {
    Queue<ImageStreamClient.ObjectRef> waiting = new ConcurrentLinkedQueue<>(objects);
    AtomicReference<Exception> failure = new AtomicReference<>();
    AtomicInteger arrived = new AtomicInteger();
    Callable<Void> reader = () -> {
      for (var ref = waiting.poll(); ref != null && failure.get() == null; ref = waiting.poll()) {
        try {
          if (stopping) {
            throw new FetchFailed(RESTARTING);
          }
          fetch(source, ref, added);
          job.reached(100 * arrived.incrementAndGet() / objects.size());
        } catch (IOException | RuntimeException e) {
          failure.compareAndSet(null, e);
        }
      }
      return null;
    };
    for (Future<Void> done : readers.invokeAll(Collections.nCopies(readsAtOnce, reader))) {
      done.get(); // anything the reader did not catch fails the study too
    }
    if (failure.get() instanceof IOException e) {
      throw e;
    }
    if (failure.get() instanceof RuntimeException e) {
      throw e;
    }
  }

  private void fetch(Source source, ImageStreamClient.ObjectRef ref, Collection<String> added) throws IOException {
    Path file = Files.createTempFile("stream-", ".dcm");
    try {
      reading.acquireUninterruptibly();
      try {
        images.fetch(source.host(), source.port(), source.aet(), ref, file);
      } finally {
        reading.release();
      }
      OrthancClient.StoredInstance stored = orthanc.storeInstance(file);
      if (!stored.alreadyHeld()) {
        // Noted at once: whatever happens next, what we brought can be removed again.
        added.add(stored.id());
        copies.addImage(ref.studyUid(), stored.id());
      }
      // The object must be the one asked for: another patient's image must never end up in this study.
      Map<String, Object> tags = orthanc.instanceTags(stored.id());
      if (!ref.studyUid().equals(tags.get("StudyInstanceUID"))
          || !ref.objectUid().equals(tags.get("SOPInstanceUID"))) {
        throw new FetchFailed("The image server sent a different image from the one asked for; nothing was kept");
      }
    } finally {
      Files.deleteIfExists(file);
    }
  }

  private void remove(String studyUid, Collection<String> instanceIds) {
    for (String id : instanceIds) {
      try {
        orthanc.deleteInstance(id);
        copies.removeImage(studyUid, id);
      } catch (RuntimeException e) {
        log.error("Could not remove an image of an unfinished fetch from the PACS: {}", e.getMessage());
      }
    }
  }

  private static String uid(Object value) {
    if (value != null && UID.matcher(value.toString()).matches()) {
      return value.toString();
    }
    throw new FetchFailed("The image server listed an image without a valid identifier");
  }
}
