package mnh.mri.burn;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.function.DoubleConsumer;
import mnh.mri.audit.AuditService;
import mnh.mri.burn.device.BurnException;
import mnh.mri.burn.device.BurnSpec;
import mnh.mri.burn.device.CancellationToken;
import mnh.mri.burn.device.DiscBurner;
import mnh.mri.burn.device.SimulatedDiscBurner;
import mnh.mri.study.entity.Study;
import mnh.mri.study.repository.StudyRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class BurnJobWorkerTest {

  @TempDir Path tmp;

  private BurnJobRepository repo;
  private DiscImageBuilder builder;
  private AuditService audit;
  private StudyRepository studyRepo;
  private BurnerProperties props;
  private BurnJob job;
  /** Every progress value the worker persisted, in order. */
  private final List<Integer> progressHistory = new ArrayList<>();
  private final List<BurnStatus> statusHistory = new ArrayList<>();
  /** Every prompt value written (null = cleared). */
  private final List<String> prompts = new ArrayList<>();
  /** The signed report the builder finds; null = report not signed. */
  private UUID reportId = UUID.randomUUID();

  @BeforeEach
  void setUp() throws IOException {
    props = new BurnerProperties(BurnerProperties.Mode.SIMULATED, List.of("SIM-1"), tmp, null, "xorriso",
        java.time.Duration.ofMinutes(5), java.time.Duration.ofMinutes(1), null, new BurnerProperties.Simulated(0, 0, ""));
    Study study = new Study();
    study.setId(UUID.randomUUID());
    study.setOrthancId("orthanc-1");
    study.setAccessionNumber("ACC1");
    studyRepo = mock(StudyRepository.class);
    when(studyRepo.findById(study.getId())).thenReturn(Optional.of(study));

    job = new BurnJob();
    job.setId(UUID.randomUUID());
    job.setStudyId(study.getId());
    job.setDrive("SIM-1");
    job.setMedia(DiscMedia.CD);
    job.setSimulated(true);
    job.setRequestedBy(UUID.randomUUID());
    statusHistory.add(BurnStatus.QUEUED);

    repo = inMemoryRepository();
    audit = mock(AuditService.class);
    builder = mock(DiscImageBuilder.class);
    when(builder.build(any(), any(), any(), any())).thenAnswer(inv -> {
      Path root = inv.getArgument(1);
      DoubleConsumer progress = inv.getArgument(2);
      Files.createDirectories(root.resolve("IMAGES"));
      Files.write(root.resolve("DICOMDIR"), new byte[2048]);
      Files.write(root.resolve("IMAGES/IM0"), new byte[400_000]);
      if (reportId != null) {
        Files.write(root.resolve(DiscImageBuilder.REPORT_FILE), new byte[30_000]);
      }
      progress.accept(0.5);
      progress.accept(1);
      return DiscImageBuilder.measure(root, "MNH_ACC1", reportId);
    });
  }

  private BurnJobWorker worker(DiscBurner burner) {
    return new BurnJobWorker(repo, studyRepo, builder, Optional.ofNullable(burner), audit, props);
  }

  private SimulatedDiscBurner simulated(String failStage) {
    return new SimulatedDiscBurner(tmp.resolve("drives"), 0, 0, failStage);
  }

  @Test
  void happyPathEndsDoneAt100WithMonotonicProgress() {
    worker(simulated("")).run(job.getId());

    assertThat(job.getStatus()).isEqualTo(BurnStatus.DONE);
    assertThat(job.getProgress()).isEqualTo(100);
    assertThat(job.getFinishedAt()).isNotNull();
    assertThat(job.getVolumeId()).isEqualTo("MNH_ACC1");
    assertThat(job.getFileCount()).isEqualTo(3);
    assertThat(job.isReportIncluded()).isTrue();
    assertThat(statusHistory).containsExactly(BurnStatus.QUEUED, BurnStatus.PREPARING, BurnStatus.WRITING,
        BurnStatus.VERIFYING, BurnStatus.DONE);
    assertThat(progressHistory).isSorted().contains(25, 75).last().isEqualTo(100);
    verify(audit).log(eq("STUDY_BURN_SIMULATED"), eq("SUCCESS"), eq(job.getRequestedBy()), eq("study"),
        eq(job.getStudyId().toString()), isNull(), isNull());
    assertThat(tmp.resolve("jobs").resolve(job.getId().toString())).as("staging removed").doesNotExist();
  }

  @Test
  void waitsForTheDiscWithAPromptThenClearsItWhenWriting() {
    List<String> calls = new ArrayList<>();
    DiscBurner needsDisc = new DiscBurner() {
      public String name() { return "test"; }
      public boolean simulated() { return false; }
      public void stage(BurnSpec spec, DoubleConsumer progress, CancellationToken token) {
        assertThat(spec.jobId()).isEqualTo(job.getId());
        calls.add("stage");
      }
      public void awaitBlankDisc(BurnSpec spec, java.util.function.Consumer<String> prompt, CancellationToken token) {
        prompt.accept("Insert a blank CD — 1 MB needed");
        assertThat(job.getStatus()).isEqualTo(BurnStatus.WAITING_FOR_DISC);
        prompt.accept("The disc in the drive is not blank. Remove it. Insert a blank CD — 1 MB needed");
      }
      public void write(BurnSpec spec, DoubleConsumer progress, CancellationToken token) {
        assertThat(job.getOperatorPrompt()).as("prompt cleared once writing").isNull();
        calls.add("write");
      }
      public void verify(BurnSpec spec, DoubleConsumer progress, CancellationToken token) { calls.add("verify"); }
      public void release(String drive) { calls.add("release " + drive); }
    };

    worker(needsDisc).run(job.getId());

    assertThat(job.getStatus()).isEqualTo(BurnStatus.DONE);
    assertThat(statusHistory).containsSubsequence(BurnStatus.PREPARING, BurnStatus.WAITING_FOR_DISC,
        BurnStatus.WRITING, BurnStatus.VERIFYING, BurnStatus.DONE);
    assertThat(prompts).hasSize(3).last().isNull();
    assertThat(calls).containsExactly("stage", "write", "verify", "release SIM-1");
  }

  @Test
  void cancelWhileWaitingForADiscUsesNoDisc() {
    BurnJobWorker[] self = new BurnJobWorker[1];
    DiscBurner waits = new DiscBurner() {
      public String name() { return "test"; }
      public boolean simulated() { return false; }
      public void awaitBlankDisc(BurnSpec spec, java.util.function.Consumer<String> prompt, CancellationToken token) {
        prompt.accept("Insert a blank CD — 1 MB needed");
        self[0].cancel(job.getId());
        token.throwIfCancelled();
      }
      public void write(BurnSpec spec, DoubleConsumer progress, CancellationToken token) {
        throw new AssertionError("must not write");
      }
      public void verify(BurnSpec spec, DoubleConsumer progress, CancellationToken token) { }
    };
    self[0] = worker(waits);

    self[0].run(job.getId());

    assertThat(job.getStatus()).isEqualTo(BurnStatus.CANCELLED);
    assertThat(job.getErrorMessage()).contains("waiting for a blank disc").contains("No disc was used");
    assertThat(job.getOperatorPrompt()).isNull();
  }

  @Test
  void failedJobsAlsoReleaseTheDrive() {
    List<String> released = new ArrayList<>();
    DiscBurner fails = new DiscBurner() {
      public String name() { return "test"; }
      public boolean simulated() { return false; }
      public void write(BurnSpec spec, DoubleConsumer progress, CancellationToken token) {
        throw new BurnException("Burn station PC1: drive error");
      }
      public void verify(BurnSpec spec, DoubleConsumer progress, CancellationToken token) { }
      public void release(String drive) { released.add(drive); }
    };

    worker(fails).run(job.getId());

    assertThat(job.getStatus()).isEqualTo(BurnStatus.FAILED);
    assertThat(released).containsExactly("SIM-1");
  }

  @Test
  void signedReportIsBurnedAndAudited() {
    worker(simulated("")).run(job.getId());

    assertThat(tmp.resolve("drives").resolve("SIM-1").resolve(DiscImageBuilder.REPORT_FILE)).exists();
    verify(audit).log(eq("REPORT_PDF_BURNED"), eq("SUCCESS"), eq(job.getRequestedBy()), eq("report"),
        eq(reportId.toString()), isNull(), isNull());
  }

  @Test
  void unsignedReportFailsUnlessImagesOnlyWasConfirmed() {
    reportId = null;

    worker(simulated("")).run(job.getId());

    assertThat(job.getStatus()).isEqualTo(BurnStatus.FAILED);
    assertThat(job.getErrorMessage()).contains("report").contains("not signed");
    assertThat(statusHistory).doesNotContain(BurnStatus.WRITING);
  }

  @Test
  void imagesOnlyDiscWhenConfirmedWithoutReport() {
    reportId = null;
    job.setWithoutReportConfirmed(true);

    worker(simulated("")).run(job.getId());

    assertThat(job.getStatus()).isEqualTo(BurnStatus.DONE);
    assertThat(job.isReportIncluded()).isFalse();
    verify(audit, never()).log(eq("REPORT_PDF_BURNED"), any(), any(), any(), any(), any(), any());
  }

  @Test
  void writeFailureEndsFailedWithTheReasonAndKeepsProgress() {
    worker(simulated("write")).run(job.getId());

    assertThat(job.getStatus()).isEqualTo(BurnStatus.FAILED);
    assertThat(job.getErrorMessage()).contains("Simulated drive error");
    assertThat(job.getProgress()).isBetween(25, 74);
    assertThat(job.getFinishedAt()).isNotNull();
    verify(audit).log(eq("STUDY_BURN_FAILED"), eq("FAILURE"), any(), anyString(), anyString(), isNull(), isNull());
    assertThat(tmp.resolve("jobs").resolve(job.getId().toString())).doesNotExist();
  }

  @Test
  void verificationFailureNeverReportsDone() {
    worker(simulated("verify")).run(job.getId());

    assertThat(job.getStatus()).isEqualTo(BurnStatus.FAILED);
    assertThat(statusHistory).doesNotContain(BurnStatus.DONE).contains(BurnStatus.VERIFYING);
    assertThat(job.getProgress()).isLessThan(100);
  }

  @Test
  void noBurnerFailsHonestly() {
    worker(null).run(job.getId());

    assertThat(job.getStatus()).isEqualTo(BurnStatus.FAILED);
    assertThat(job.getErrorMessage()).contains("No disc burner");
  }

  @Test
  void studyTooLargeForTheChosenMediaFailsAfterPreparing() throws IOException {
    doAnswer(inv -> {
      Path root = inv.getArgument(1);
      Files.createDirectories(root);
      Files.write(root.resolve("DICOMDIR"), new byte[1]);
      DiscImageBuilder.DiscTree real = DiscImageBuilder.measure(root, "MNH_ACC1", reportId);
      return new DiscImageBuilder.DiscTree(root, "MNH_ACC1", real.contentBytes(), 1, DiscMedia.CD.capacityBytes() + 1,
          reportId);
    }).when(builder).build(any(), any(), any(), any());

    worker(simulated("")).run(job.getId());

    assertThat(job.getStatus()).isEqualTo(BurnStatus.FAILED);
    assertThat(job.getErrorMessage()).contains("does not fit").contains("DVD");
    assertThat(statusHistory).doesNotContain(BurnStatus.WRITING);
  }

  @Test
  void cancelRequestedBeforeStartUsesNoDisc() {
    job.setCancelRequested(true);

    worker(simulated("")).run(job.getId());

    assertThat(job.getStatus()).isEqualTo(BurnStatus.CANCELLED);
    assertThat(job.getErrorMessage()).contains("No disc was used");
    verify(audit).log(eq("STUDY_BURN_CANCELLED"), eq("FAILURE"), any(), anyString(), anyString(), isNull(), isNull());
  }

  @Test
  void cancelWhileWritingWarnsTheDiscIsUnusable() {
    BurnJobWorker[] self = new BurnJobWorker[1];
    DiscBurner cancelsMidWrite = new DiscBurner() {
      public String name() { return "test"; }
      public boolean simulated() { return true; }
      public void write(BurnSpec spec, DoubleConsumer progress, CancellationToken token) {
        progress.accept(0.3);
        self[0].cancel(job.getId());
        token.throwIfCancelled();
      }
      public void verify(BurnSpec spec, DoubleConsumer progress, CancellationToken token) {
        throw new AssertionError("must not verify a cancelled burn");
      }
    };
    self[0] = worker(cancelsMidWrite);

    self[0].run(job.getId());

    assertThat(job.getStatus()).isEqualTo(BurnStatus.CANCELLED);
    assertThat(job.getErrorMessage()).contains("probably unusable");
  }

  @Test
  void unexpectedErrorsBecomeAGenericFailure() throws IOException {
    doThrow(new IOException("connection reset")).when(builder).build(any(), any(), any(), any());

    worker(simulated("")).run(job.getId());

    assertThat(job.getStatus()).isEqualTo(BurnStatus.FAILED);
    assertThat(job.getErrorMessage()).contains("Unexpected error").doesNotContain("connection reset");
  }

  @Test
  void ignoresJobsThatAreNotQueued() {
    job.setStatus(BurnStatus.FAILED);

    worker(simulated("")).run(job.getId());

    assertThat(statusHistory).containsExactly(BurnStatus.QUEUED);
  }

  @Test
  void burnExceptionMessageIsShownAsIs() {
    DiscBurner broken = new DiscBurner() {
      public String name() { return "test"; }
      public boolean simulated() { return false; }
      public void write(BurnSpec spec, DoubleConsumer progress, CancellationToken token) {
        throw new BurnException("No writable disc in drive SIM-1. Insert a blank CD-R 700 MB and try again.");
      }
      public void verify(BurnSpec spec, DoubleConsumer progress, CancellationToken token) { }
    };

    worker(broken).run(job.getId());

    assertThat(job.getErrorMessage()).isEqualTo(
        "No writable disc in drive SIM-1. Insert a blank CD-R 700 MB and try again.");
  }

  /** Repository mock whose guarded updates behave like the real conditional UPDATEs. */
  private BurnJobRepository inMemoryRepository() {
    BurnJobRepository r = mock(BurnJobRepository.class);
    when(r.findById(job.getId())).thenAnswer(inv -> Optional.of(job));
    when(r.transition(eq(job.getId()), any(), any(), anyInt())).thenAnswer(inv -> {
      if (job.getStatus() != inv.getArgument(1)) return 0;
      setStatus(inv.getArgument(2));
      setProgress(inv.getArgument(3));
      return 1;
    });
    when(r.advanceProgress(eq(job.getId()), any(), anyInt())).thenAnswer(inv -> {
      int p = inv.getArgument(2);
      if (job.getStatus() != inv.getArgument(1) || job.getProgress() >= p) return 0;
      setProgress(p);
      return 1;
    });
    when(r.recordDiscContents(eq(job.getId()), anyString(), anyLong(), anyInt(), anyBoolean())).thenAnswer(inv -> {
      job.setVolumeId(inv.getArgument(1));
      job.setDiscBytes(inv.getArgument(2));
      job.setFileCount(inv.getArgument(3));
      job.setReportIncluded(inv.getArgument(4));
      return 1;
    });
    when(r.updatePrompt(eq(job.getId()), any())).thenAnswer(inv -> {
      job.setOperatorPrompt(inv.getArgument(1));
      prompts.add(inv.getArgument(1));
      return 1;
    });
    when(r.complete(eq(job.getId()), any())).thenAnswer(inv -> {
      if (job.getStatus() != BurnStatus.VERIFYING) return 0;
      setStatus(BurnStatus.DONE);
      setProgress(100);
      job.setFinishedAt(inv.getArgument(1));
      return 1;
    });
    when(r.abort(eq(job.getId()), any(), any(), any(), any())).thenAnswer(inv -> {
      if (job.getStatus() != inv.getArgument(1)) return 0;
      setStatus(inv.getArgument(2));
      job.setErrorMessage(inv.getArgument(3));
      job.setFinishedAt((Instant) inv.getArgument(4));
      job.setOperatorPrompt(null);   // as the real abort query
      return 1;
    });
    return r;
  }

  private void setStatus(BurnStatus s) {
    job.setStatus(s);
    statusHistory.add(s);
  }

  private void setProgress(int p) {
    job.setProgress(p);
    progressHistory.add(p);
  }
}
