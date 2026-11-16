package mnh.mri.send;

import java.time.Instant;
import java.util.List;
import java.util.UUID;
import mnh.mri.audit.AuditService;
import mnh.mri.auth.repository.UserRepository;
import mnh.mri.dicomnode.DicomNodeService;
import mnh.mri.study.repository.StudyRepository;
import mnh.mri.webhook.OrthancClient;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class StudySendService {

  private static final Logger log = LoggerFactory.getLogger(StudySendService.class);

  private final StudySendJobRepository jobRepo;
  private final StudyRepository studyRepo;
  private final UserRepository userRepo;
  private final DicomNodeService nodeService;
  private final OrthancClient orthancClient;
  private final AuditService auditService;

  public StudySendService(StudySendJobRepository jobRepo, StudyRepository studyRepo,
      UserRepository userRepo, DicomNodeService nodeService,
      OrthancClient orthancClient, AuditService auditService) {
    this.jobRepo = jobRepo;
    this.studyRepo = studyRepo;
    this.userRepo = userRepo;
    this.nodeService = nodeService;
    this.orthancClient = orthancClient;
    this.auditService = auditService;
  }

  @Transactional
  public StudySendJob enqueue(UUID studyId, String nodeName, UUID requestingUserId) {
    var study = studyRepo.findById(studyId)
        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Study not found"));
    // Validate that the DICOM node exists in Orthanc
    nodeService.get(nodeName);

    StudySendJob job = new StudySendJob();
    job.setStudy(study);
    job.setNodeName(nodeName);
    userRepo.findById(requestingUserId).ifPresent(job::setInitiatedBy);
    job = jobRepo.save(job);

    auditService.log("STUDY_SEND_QUEUED", requestingUserId,
        "studyId=" + studyId + " node=" + nodeName + " jobId=" + job.getId(), null);

    executeSend(job.getId());
    return job;
  }

  @Transactional(readOnly = true)
  public List<StudySendJob> listByStudy(UUID studyId) {
    return jobRepo.findByStudyIdOrderByCreatedAtDesc(studyId);
  }

  @Async
  protected void executeSend(UUID jobId) {
    StudySendJob job = jobRepo.findById(jobId).orElse(null);
    if (job == null) return;
    job.setStatus(StudySendJob.Status.IN_PROGRESS);
    jobRepo.save(job);
    try {
      String orthancId = job.getStudy().getOrthancId();
      orthancClient.sendStudyToModality(orthancId, job.getNodeName());
      job.setStatus(StudySendJob.Status.DONE);
      job.setCompletedAt(Instant.now());
      log.info("C-STORE sent study={} to node={}", orthancId, job.getNodeName());
    } catch (Exception e) {
      job.setStatus(StudySendJob.Status.FAILED);
      job.setErrorMessage(e.getMessage());
      job.setCompletedAt(Instant.now());
      log.warn("C-STORE failed study={} node={}: {}", job.getStudy().getOrthancId(), job.getNodeName(), e.getMessage());
    }
    jobRepo.save(job);
  }
}
