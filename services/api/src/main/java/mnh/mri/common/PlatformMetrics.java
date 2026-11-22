package mnh.mri.common;

import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.binder.MeterBinder;
import java.time.Duration;
import java.time.Instant;
import java.util.EnumSet;
import java.util.Map;
import java.util.function.ToDoubleFunction;
import mnh.mri.analysis.entity.AnalysisJobStatus;
import mnh.mri.analysis.repository.AnalysisJobRepository;
import mnh.mri.critical.entity.CriticalStatus;
import mnh.mri.critical.repository.CriticalResultRepository;
import mnh.mri.mwl.WorklistSyncJob;
import mnh.mri.mwl.entity.WorklistStatus;
import mnh.mri.mwl.repository.WorklistEntryRepository;
import mnh.mri.webhook.OrthancClient;
import mnh.mri.webhook.OrthancReconciliationJob;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Component;

/**
 * Clinical-operations metrics for Prometheus (/api/v1/prometheus, internal network only).
 *
 * <p>Values come from one snapshot refreshed at most every {@value #MAX_AGE_SECONDS} s, so a
 * scrape never hammers the database or Orthanc. A failed refresh keeps the previous values
 * except {@code mri_orthanc_up}, which drops to 0.
 */
@Component
public class PlatformMetrics implements MeterBinder {

  private static final Logger log = LoggerFactory.getLogger(PlatformMetrics.class);
  static final long MAX_AGE_SECONDS = 20;

  private final OrthancClient orthanc;
  private final AnalysisJobRepository jobs;
  private final CriticalResultRepository critical;
  private final WorklistEntryRepository worklist;
  private final ObjectProvider<OrthancReconciliationJob> reconciliation;
  private final ObjectProvider<WorklistSyncJob> worklistSync;

  private volatile Snapshot snapshot = Snapshot.EMPTY;

  record Snapshot(Instant takenAt, double orthancUp, double orthancStudies, double orthancInstances,
      double orthancDiskBytes, double analysisQueued, double analysisRunning, double criticalOpen,
      double criticalOverdue, double worklistOpen, double worklistErrors, double reconcileMissing,
      double reconcileFailed, double reconcileLastSuccessAge) {
    static final Snapshot EMPTY = new Snapshot(Instant.EPOCH, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, -1);
  }

  public PlatformMetrics(OrthancClient orthanc, AnalysisJobRepository jobs, CriticalResultRepository critical,
      WorklistEntryRepository worklist, ObjectProvider<OrthancReconciliationJob> reconciliation,
      ObjectProvider<WorklistSyncJob> worklistSync) {
    this.orthanc = orthanc;
    this.jobs = jobs;
    this.critical = critical;
    this.worklist = worklist;
    this.reconciliation = reconciliation;
    this.worklistSync = worklistSync;
  }

  @Override
  public void bindTo(MeterRegistry r) {
    gauge(r, "mri_orthanc_up", "1 if the PACS (Orthanc) answered the last check", Snapshot::orthancUp);
    gauge(r, "mri_orthanc_studies", "Studies stored in the PACS", Snapshot::orthancStudies);
    gauge(r, "mri_orthanc_instances", "Images stored in the PACS", Snapshot::orthancInstances);
    gauge(r, "mri_orthanc_disk_bytes", "Disk used by the PACS", Snapshot::orthancDiskBytes);
    gauge(r, "mri_analysis_jobs_queued", "AI analyses waiting", Snapshot::analysisQueued);
    gauge(r, "mri_analysis_jobs_running", "AI analyses running", Snapshot::analysisRunning);
    gauge(r, "mri_critical_results_open", "Critical results awaiting acknowledgement", Snapshot::criticalOpen);
    gauge(r, "mri_critical_results_overdue", "Critical results past their acknowledgement deadline",
        Snapshot::criticalOverdue);
    gauge(r, "mri_worklist_open_entries", "Scanner worklist entries waiting to be performed", Snapshot::worklistOpen);
    gauge(r, "mri_worklist_entries_with_errors", "Open worklist entries whose publish failed", Snapshot::worklistErrors);
    gauge(r, "mri_ingestion_missing_studies", "PACS studies not on the worklist at the last reconciliation",
        Snapshot::reconcileMissing);
    gauge(r, "mri_ingestion_failed_studies", "Studies the last reconciliation could not register",
        Snapshot::reconcileFailed);
    gauge(r, "mri_ingestion_last_reconcile_age_seconds",
        "Seconds since the last successful reconciliation (-1 = none yet)", Snapshot::reconcileLastSuccessAge);
  }

  private void gauge(MeterRegistry r, String name, String help, ToDoubleFunction<Snapshot> value) {
    Gauge.builder(name, this, m -> value.applyAsDouble(m.current())).description(help).register(r);
  }

  synchronized Snapshot current() {
    if (Duration.between(snapshot.takenAt(), Instant.now()).getSeconds() >= MAX_AGE_SECONDS) {
      snapshot = take(snapshot);
    }
    return snapshot;
  }

  Snapshot take(Snapshot previous) {
    double up = 0, studies = previous.orthancStudies(), instances = previous.orthancInstances(),
        disk = previous.orthancDiskBytes();
    try {
      Map<String, Object> s = orthanc.statistics();
      studies = num(s.get("CountStudies"));
      instances = num(s.get("CountInstances"));
      disk = num(s.get("TotalDiskSize"));
      up = 1;
    } catch (RuntimeException e) {
      log.debug("Orthanc statistics unavailable: {}", e.getMessage());
    }
    try {
      var rec = reconciliation.getIfAvailable();
      var recResult = rec != null ? rec.lastResult() : null;
      var recAt = rec != null ? rec.lastSuccessAt() : null;
      return new Snapshot(Instant.now(), up, studies, instances, disk,
          jobs.countByStatus(AnalysisJobStatus.QUEUED), jobs.countByStatus(AnalysisJobStatus.RUNNING),
          critical.countByStatus(CriticalStatus.OPEN),
          critical.countByStatusAndAckDueAtBefore(CriticalStatus.OPEN, Instant.now()),
          worklist.countByStatus(WorklistStatus.SCHEDULED) + worklist.countByStatus(WorklistStatus.PUBLISHED),
          worklist.countByStatusInAndLastErrorIsNotNull(EnumSet.of(WorklistStatus.SCHEDULED, WorklistStatus.PUBLISHED)),
          recResult != null ? recResult.missing() - recResult.notYetStable() : 0,
          recResult != null ? recResult.failed() : 0,
          recAt != null ? Duration.between(recAt, Instant.now()).getSeconds() : -1);
    } catch (RuntimeException e) {
      log.warn("Metrics snapshot failed (database?): {}", e.getMessage());
      return new Snapshot(Instant.now(), up, studies, instances, disk, previous.analysisQueued(),
          previous.analysisRunning(), previous.criticalOpen(), previous.criticalOverdue(), previous.worklistOpen(),
          previous.worklistErrors(), previous.reconcileMissing(), previous.reconcileFailed(),
          previous.reconcileLastSuccessAge());
    }
  }

  /** Orthanc sends counts as numbers but sizes (TotalDiskSize) as strings: accept both. */
  static double num(Object o) {
    if (o instanceof Number n) return n.doubleValue();
    if (o instanceof String str) {
      try {
        return Double.parseDouble(str.trim());
      } catch (NumberFormatException e) {
        return 0;
      }
    }
    return 0;
  }
}
