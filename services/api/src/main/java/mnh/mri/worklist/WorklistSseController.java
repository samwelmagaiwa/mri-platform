package mnh.mri.worklist;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.io.IOException;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import mnh.mri.mwl.dto.ScannerHealthDto;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.MediaType;
import org.springframework.scheduling.annotation.Scheduled;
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

  private final CopyOnWriteArrayList<SseEmitter> emitters = new CopyOnWriteArrayList<>();

  @Operation(summary = "Subscribe to real-time worklist push events (SSE)")
  @GetMapping(value = "/events", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
  public SseEmitter subscribe() {
    SseEmitter emitter = new SseEmitter(SSE_TIMEOUT_MS);
    emitters.add(emitter);
    emitter.onCompletion(() -> emitters.remove(emitter));
    emitter.onTimeout(() -> emitters.remove(emitter));
    emitter.onError(e -> emitters.remove(emitter));
    return emitter;
  }

  /** Called by StudyService / webhook whenever a worklist change occurs. */
  public void broadcast(WorklistEvent event) {
    var dead = new java.util.ArrayList<SseEmitter>();
    for (SseEmitter emitter : emitters) {
      try {
        emitter.send(SseEmitter.event().name(event.type()).data(event));
      } catch (IOException e) {
        dead.add(emitter);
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
    var dead = new java.util.ArrayList<SseEmitter>();
    for (SseEmitter emitter : emitters) {
      try {
        emitter.send(SseEmitter.event().comment("heartbeat"));
      } catch (IOException e) {
        dead.add(emitter);
      }
    }
    emitters.removeAll(dead);
  }

  public record WorklistEvent(String type, Object payload) {}
}
