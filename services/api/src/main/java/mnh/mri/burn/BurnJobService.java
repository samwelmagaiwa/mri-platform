package mnh.mri.burn;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.Arrays;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import mnh.mri.audit.AuditService;
import mnh.mri.burn.device.DiscBurner;
import mnh.mri.burn.dto.BurnDtos.BurnJobDto;
import mnh.mri.burn.dto.BurnDtos.BurnPlanDto;
import mnh.mri.burn.dto.BurnDtos.BurnerDto;
import mnh.mri.burn.dto.BurnDtos.DriveDto;
import mnh.mri.burn.dto.BurnDtos.MediaOptionDto;
import mnh.mri.burn.dto.BurnDtos.ReportOnDiscDto;
import mnh.mri.burn.dto.BurnDtos.StartBurnRequest;
import mnh.mri.download.OrthancExportClient;
import mnh.mri.download.OrthancExportClient.StudyStatistics;
import mnh.mri.report.ReportService;
import mnh.mri.report.entity.ReportStatus;
import mnh.mri.study.entity.Study;
import mnh.mri.study.repository.StudyRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClientException;
import org.springframework.web.server.ResponseStatusException;

/**
 * Patient disc burning: checks that a burner, a free drive, enough disc and staging space
 * exist, creates the job and hands it to {@link BurnJobWorker}. Writing study images to
 * removable media is audited at request, completion, failure and cancellation.
 */
@Service
public class BurnJobService {

  private static final Logger log = LoggerFactory.getLogger(BurnJobService.class);

  static final String NO_BURNER_HELP = BurnJobWorker.NO_BURNER
      + " Use \"Download for USB/CD (ZIP)\" and burn its contents with the disc software on a workstation.";
  static final String SIMULATED_NOTE =
      "Simulation only (development setting): NO physical disc is written, nothing can be handed to a patient.";
  /** Allowance for DICOMDIR records (per instance), README.TXT and REPORT.PDF. */
  static final long DICOMDIR_BYTES_PER_INSTANCE = 1024;
  static final long README_BYTES = 4096;
  static final long REPORT_PDF_BYTES = 2L * 1024 * 1024;
  static final String REPORT_NOT_SIGNED = "The report for this study is not signed yet, so it cannot go on the disc. "
      + "Sign the report first, or confirm that you want to burn the images only.";
  /** Headroom kept free on the staging volume. */
  static final long STAGING_HEADROOM_BYTES = 256L * 1024 * 1024;

  private final BurnJobRepository repo;
  private final StudyRepository studyRepo;
  private final OrthancExportClient orthanc;
  private final Optional<DiscBurner> burner;
  private final BurnJobWorker worker;
  private final ReportService reports;
  private final AuditService audit;
  private final BurnerProperties props;

  public BurnJobService(BurnJobRepository repo, StudyRepository studyRepo, OrthancExportClient orthanc,
      Optional<DiscBurner> burner, BurnJobWorker worker, ReportService reports, AuditService audit,
      BurnerProperties props) {
    this.reports = reports;
    this.repo = repo;
    this.studyRepo = studyRepo;
    this.orthanc = orthanc;
    this.burner = burner;
    this.worker = worker;
    this.audit = audit;
    this.props = props;
  }

  /** Jobs cannot survive a restart (the burn process died with the JVM): fail them honestly. */
  @EventListener(ApplicationReadyEvent.class)
  public void failInterruptedJobs() {
    for (BurnJob job : repo.findByStatusIn(BurnStatus.ACTIVE)) {
      repo.abort(job.getId(), job.getStatus(), BurnStatus.FAILED,
          "Interrupted by a server restart. If writing had started, discard that disc and burn again.",
          Instant.now());
      log.warn("Burn job {} was interrupted by a restart during {}", job.getId(), job.getStatus());
    }
  }

  public BurnPlanDto plan(UUID studyId) {
    Study study = burnableStudy(studyId);
    StudyStatistics stats = statistics(study);
    long estimate = estimateFootprint(stats);
    List<MediaOptionDto> media = Arrays.stream(DiscMedia.values())
        .map(m -> new MediaOptionDto(m, m.label(), m.capacityBytes(), DiscCapacity.fits(estimate, m),
            DiscCapacity.refusal(estimate, m).orElse(null)))
        .toList();
    BurnJobDto active = repo.findFirstByStudyIdAndStatusInOrderByCreatedAtDesc(studyId, BurnStatus.ACTIVE)
        .map(BurnJobDto::from).orElse(null);
    String reportStatus = reports.reportStatus(studyId).map(Enum::name).orElse("NONE");
    return new BurnPlanDto(studyId, estimate, (int) stats.instanceCount(),
        DiscCapacity.smallestFitting(estimate).orElse(null), media, burnerStatus(),
        new ReportOnDiscDto(reportStatus, ReportStatus.SIGNED.name().equals(reportStatus)), active);
  }

  public BurnJobDto start(UUID studyId, StartBurnRequest req, UUID userId, String ip, String userAgent) {
    DiscBurner disc = burner.orElseThrow(() ->
        new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, NO_BURNER_HELP));
    if (!props.drives().contains(req.drive())) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown drive. Choose one of: "
          + String.join(", ", props.drives()));
    }
    DiscBurner.DriveAvailability availability = disc.availability(req.drive());
    if (!availability.ready()) {
      throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, availability.detail());
    }
    boolean simulated = disc.simulatedOn(req.drive());
    Study study = burnableStudy(studyId);
    boolean reportSigned = reports.reportStatus(studyId).filter(s -> s == ReportStatus.SIGNED).isPresent();
    if (!reportSigned && !req.withoutReport()) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, REPORT_NOT_SIGNED);
    }
    long estimate = estimateFootprint(statistics(study));
    DiscCapacity.refusal(estimate, req.media()).ifPresent(reason -> {
      throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_CONTENT, reason);
    });
    if (busyDrives().contains(req.drive())) {
      throw driveBusy(req.drive());
    }
    requireStagingSpace(estimate, simulated);

    BurnJob job = new BurnJob();
    job.setStudyId(studyId);
    job.setDrive(req.drive());
    job.setMedia(req.media());
    job.setSimulated(simulated);
    job.setWithoutReportConfirmed(!reportSigned);
    job.setRequestedBy(userId);
    try {
      job = repo.saveAndFlush(job);
    } catch (DataIntegrityViolationException e) {
      throw driveBusy(req.drive());   // lost the race for the drive (uq_burn_jobs_active_drive)
    }
    audit.log("STUDY_BURN_REQUESTED", "SUCCESS", userId, "study", studyId.toString(), ip, userAgent);
    worker.submit(job.getId());
    return BurnJobDto.from(job);
  }

  public BurnJobDto get(UUID jobId) {
    return BurnJobDto.from(find(jobId));
  }

  public BurnJobDto cancel(UUID jobId, UUID userId, String ip, String userAgent) {
    BurnJob job = find(jobId);
    if (!job.getStatus().isActive() || repo.requestCancel(jobId, BurnStatus.ACTIVE) == 0) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, "This burn has already finished.");
    }
    audit.log("STUDY_BURN_CANCEL_REQUESTED", "SUCCESS", userId, "study", job.getStudyId().toString(),
        ip, userAgent);
    if (!worker.cancel(jobId)) {
      // Not running in this process (should not happen after restart recovery): end it here.
      repo.abort(jobId, job.getStatus(), BurnStatus.CANCELLED, BurnJobWorker.cancelMessage(job.getStatus()),
          Instant.now());
    }
    return get(jobId);
  }

  /** The operator says the blank disc is in: ask the drive to look again now. */
  public BurnJobDto recheck(UUID jobId) {
    BurnJob job = find(jobId);
    if (job.getStatus() != BurnStatus.WAITING_FOR_DISC) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, "This burn is not waiting for a disc.");
    }
    burner.ifPresent(b -> b.recheck(job.getDrive()));
    return BurnJobDto.from(job);
  }

  /** Upper-bound disc footprint from what the PACS reports, before anything is exported. */
  long estimateFootprint(StudyStatistics stats) {
    long[] viewer = viewerSizes();
    long content = stats.uncompressedBytes() + stats.instanceCount() * DICOMDIR_BYTES_PER_INSTANCE
        + README_BYTES + REPORT_PDF_BYTES + Arrays.stream(viewer).sum();
    return DiscCapacity.estimate(content, stats.instanceCount() + 3 + viewer.length);
  }

  BurnerDto burnerStatus() {
    if (burner.isEmpty()) {
      return new BurnerDto(false, "none", false, NO_BURNER_HELP, List.of());
    }
    DiscBurner disc = burner.get();
    Set<String> busy = busyDrives();
    List<DriveDto> drives = props.drives().stream().map(d -> {
      DiscBurner.DriveAvailability a = disc.availability(d);
      return new DriveDto(d, busy.contains(d), a.ready(), a.detail());
    }).toList();
    boolean simulated = props.drives().stream().anyMatch(disc::simulatedOn);
    String message = simulated ? SIMULATED_NOTE
        : drives.stream().noneMatch(DriveDto::ready) ? drives.stream().map(DriveDto::detail)
            .filter(java.util.Objects::nonNull).findFirst().orElse("No drive is ready.")
        : null;
    return new BurnerDto(true, disc.name(), simulated, message, drives);
  }

  private Set<String> busyDrives() {
    return repo.findByStatusIn(BurnStatus.ACTIVE).stream().map(BurnJob::getDrive).collect(Collectors.toSet());
  }

  private void requireStagingSpace(long estimate, boolean simulated) {
    // A simulated burn also keeps its "disc" on this volume.
    long needed = estimate * (simulated ? 2 : 1) + STAGING_HEADROOM_BYTES;
    try {
      Path dir = Files.createDirectories(props.workDir());
      long usable = Files.getFileStore(dir).getUsableSpace();
      if (usable < needed) {
        throw new ResponseStatusException(HttpStatus.INSUFFICIENT_STORAGE,
            "Not enough free space on the server to prepare the disc (needs " + DiscCapacity.humanBytes(needed)
                + ", " + DiscCapacity.humanBytes(usable) + " free). Ask an administrator to free space.");
      }
    } catch (IOException e) {
      throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
          "The disc staging folder is not usable. Ask an administrator to check burner.work-dir.", e);
    }
  }

  private long[] viewerSizes() {
    Path viewer = props.viewerDir();
    if (viewer == null || !Files.isDirectory(viewer)) {
      return new long[0];
    }
    try (Stream<Path> walk = Files.walk(viewer)) {
      return walk.filter(Files::isRegularFile).mapToLong(p -> p.toFile().length()).toArray();
    } catch (IOException e) {
      log.warn("Cannot read burner.viewer-dir {}: {}", viewer, e.getMessage());
      return new long[0];
    }
  }

  private Study burnableStudy(UUID studyId) {
    Study study = studyRepo.findById(studyId)
        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Study not found"));
    if (study.getDeletedAt() != null) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, "Study is deleted");
    }
    if (study.getOrthancId() == null || study.getOrthancId().isBlank()) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, "Study images are not in the PACS yet");
    }
    return study;
  }

  private StudyStatistics statistics(Study study) {
    try {
      return orthanc.studyStatistics(study.getOrthancId());
    } catch (RestClientException e) {
      throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "The PACS did not answer. Try again.", e);
    }
  }

  private BurnJob find(UUID jobId) {
    return repo.findById(jobId)
        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Burn job not found"));
  }

  private static ResponseStatusException driveBusy(String drive) {
    return new ResponseStatusException(HttpStatus.CONFLICT,
        "Drive " + drive + " is busy with another burn. Wait for it to finish.");
  }
}
