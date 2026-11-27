package mnh.mri.mwl;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import mnh.mri.mwl.dto.ScannerHealthDto;
import mnh.mri.webhook.OrthancClient;
import mnh.mri.worklist.WorklistSseController;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

/**
 * Monitors DICOM scanner connectivity by sending periodic C-ECHO requests through Orthanc.
 *
 * <p>Runs every 60 seconds (configurable via {@code mwl.health-interval-ms}).
 * A node is marked DEGRADED after 1–2 consecutive C-ECHO failures, OFFLINE after 3.
 * Any success resets the failure counter immediately.
 *
 * <p>Status changes are broadcast over SSE ("scanner-health" event) so the Angular
 * frontend can show live green/amber/red indicators without polling.
 */
@Service
@ConditionalOnProperty(name = "mwl.enabled", havingValue = "true", matchIfMissing = true)
public class OrthancHealthService {

  private static final Logger log = LoggerFactory.getLogger(OrthancHealthService.class);
  /** Consecutive failures before declaring a node OFFLINE. */
  private static final int OFFLINE_THRESHOLD = 3;

  private final OrthancClient orthanc;
  private final WorklistSseController sse;
  private final ConcurrentHashMap<String, ScannerHealthDto> health = new ConcurrentHashMap<>();

  public OrthancHealthService(OrthancClient orthanc, WorklistSseController sse) {
    this.orthanc = orthanc;
    this.sse = sse;
  }

  @Scheduled(
      initialDelayString = "${mwl.health-initial-ms:8000}",
      fixedDelayString   = "${mwl.health-interval-ms:60000}")
  public void checkAll() {
    List<String> names;
    try {
      names = orthanc.listModalities();
    } catch (Exception e) {
      log.debug("Health check skipped — Orthanc unreachable: {}", e.getMessage());
      return;
    }
    if (names.isEmpty()) return;

    List<ScannerHealthDto> snapshot = new ArrayList<>(names.size());
    for (String name : names) {
      ScannerHealthDto dto = probe(name);
      ScannerHealthDto prev = health.put(name, dto);
      if (prev == null || !prev.status().equals(dto.status())) {
        log.info("Scanner [{}] {} → {} latency={}ms failures={}",
            name, prev == null ? "NEW" : prev.status(), dto.status(),
            dto.latencyMs(), dto.consecutiveFailures());
      }
      snapshot.add(dto);
    }
    sse.broadcastScannerHealth(snapshot);
  }

  /** Returns the latest health snapshot for all known scanner nodes. */
  public List<ScannerHealthDto> getAll() {
    return List.copyOf(health.values());
  }

  // ── private helpers ──────────────────────────────────────────────────────

  private ScannerHealthDto probe(String name) {
    Map<String, Object> cfg = orthanc.getModality(name);
    String aet  = str(cfg, "AET",  name);
    String host = str(cfg, "Host", "?");
    int    port = num(cfg, "Port", 0);

    ScannerHealthDto prev     = health.get(name);
    int              failures = prev != null ? prev.consecutiveFailures() : 0;

    long latency = orthanc.echoModality(name); // ms, or -1 on failure (timeout = 5 s)
    if (latency >= 0) {
      return new ScannerHealthDto(name, aet, host, port, "ONLINE", latency, Instant.now(), 0);
    }
    failures = Math.min(failures + 1, 99);
    String status = failures >= OFFLINE_THRESHOLD ? "OFFLINE" : "DEGRADED";
    return new ScannerHealthDto(name, aet, host, port, status, 0, Instant.now(), failures);
  }

  private static String str(Map<String, Object> m, String k, String def) {
    Object v = m.get(k);
    return v instanceof String s ? s : def;
  }

  private static int num(Map<String, Object> m, String k, int def) {
    Object v = m.get(k);
    return v instanceof Number n ? n.intValue() : def;
  }
}
