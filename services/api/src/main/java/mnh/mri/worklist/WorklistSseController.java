package mnh.mri.worklist;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.io.IOException;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import mnh.mri.mwl.dto.ScannerHealthDto;
import mnh.mri.study.access.StudyAccessPolicy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.MediaType;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

/**
 * Server-Sent Events endpoint for real-time worklist updates.
 * Clients subscribe at GET /api/v1/worklist/events and receive
 * "worklist-updated" events whenever a new study arrives or a study
 * changes priority/status.
 */
@Tag(name = "Worklist SSE", description = "Real-time worklist push events")
@RestController
@RequestMapping("/api/v1/worklist")
public class WorklistSseController {

  private static final Logger log = LoggerFactory.getLogger(WorklistSseController.class);
  private static final long SSE_TIMEOUT_MS = 5 * 60 * 1000L; // 5 minutes

  /**
   * One connected client. A {@code restricted} client (a doctor, who may see only their own patients) receives no
   * study events at all: the events carry patient names and IDs of every study that arrives.
   */
  private record Subscriber(SseEmitter emitter, boolean restricted) {}

  private final CopyOnWriteArrayList<Subscriber> emitters = new CopyOnWriteArrayList<>();
  private final StudyAccessPolicy access;

  public WorklistSseController(StudyAccessPolicy access) {
    this.access = access;
  }

  @Operation(summary = "Subscribe to real-time worklist push events (SSE)")
  @GetMapping(value = "/events", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
  public SseEmitter subscribe(Authentication authentication) {
    SseEmitter emitter = newEmitter();
    Subscriber subscriber = new Subscriber(emitter, access.isClinicianOnly(authentication));
    emitters.add(subscriber);
    emitter.onCompletion(() -> emitters.remove(subscriber));
    emitter.onTimeout(() -> emitters.remove(subscriber));
    emitter.onError(e -> emitters.remove(subscriber));
    return emitter;
  }

  /** Seam for tests: they hand out an emitter that records what is sent to it. */
  SseEmitter newEmitter() {
    return new SseEmitter(SSE_TIMEOUT_MS);
  }

  /** Called by StudyService / webhook whenever a worklist change occurs. */
  public void broadcast(WorklistEvent event) {
    var dead = new java.util.ArrayList<Subscriber>();
    for (Subscriber subscriber : emitters) {
      if (subscriber.restricted()) {
        continue;
      }
      try {
        subscriber.emitter().send(SseEmitter.event().name(event.type()).data(event));
      } catch (IOException e) {
        dead.add(subscriber);
      }
    }
    emitters.removeAll(dead);
  }

  /** Pushes a fresh scanner health snapshot to all subscribers. */
  public void broadcastScannerHealth(List<ScannerHealthDto> nodes) {
    broadcast(new WorklistEvent("scanner-health", nodes));
  }

  /** Heartbeat — keeps proxies from closing idle connections. */
  @Scheduled(fixedDelay = 25_000)
  void heartbeat() {
    var dead = new java.util.ArrayList<Subscriber>();
    for (Subscriber subscriber : emitters) {
      try {
        subscriber.emitter().send(SseEmitter.event().comment("heartbeat"));
      } catch (IOException e) {
        dead.add(subscriber);
      }
    }
    emitters.removeAll(dead);
  }

  public record WorklistEvent(String type, Object payload) {}
}
