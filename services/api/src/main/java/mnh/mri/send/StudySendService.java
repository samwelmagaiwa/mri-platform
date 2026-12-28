package mnh.mri.send;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import mnh.mri.audit.AuditService;
import mnh.mri.auth.repository.UserRepository;
import mnh.mri.dicomnode.DicomNodeService;
import mnh.mri.study.repository.StudyRepository;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.server.ResponseStatusException;

@Service
public class StudySendService {

  private final StudySendJobRepository jobRepo;
  private final StudyRepository studyRepo;
  private final UserRepository userRepo;
  private final DicomNodeService nodeService;
  private final StudySendWorker worker;
  private final AuditService auditService;

  public StudySendService(StudySendJobRepository jobRepo, StudyRepository studyRepo,
      UserRepository userRepo, DicomNodeService nodeService,
      StudySendWorker worker, AuditService auditService) {
    this.jobRepo = jobRepo;
    this.studyRepo = studyRepo;
    this.userRepo = userRepo;
    this.nodeService = nodeService;
    this.worker = worker;
    this.auditService = auditService;
  }

  @Transactional
  public StudySendJob enqueue(UUID studyId, String nodeName, UUID requestingUserId) {
    var study = studyRepo.findById(studyId)
        // A study in the recycle bin must not leave the hospital's PACS.
        .filter(s -> s.getDeletedAt() == null)
        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Study not found"));
    nodeService.requireSendDestination(nodeName);

    StudySendJob job = new StudySendJob();
    job.setStudy(study);
    job.setNodeName(nodeName);
    userRepo.findById(requestingUserId).ifPresent(job::setInitiatedBy);
    job = jobRepo.save(job);

    auditService.log("STUDY_SEND_QUEUED", "SUCCESS", requestingUserId,
        "STUDY", studyId.toString(), null, null, Map.of("node", nodeName));

    startAfterCommit(job.getId());
    return job;
  }

  @Transactional(readOnly = true)
  public List<StudySendJob> listByStudy(UUID studyId) {
    return jobRepo.findByStudyIdOrderByCreatedAtDesc(studyId);
  }

  private void startAfterCommit(UUID jobId) {
    // The worker reads the row on its own thread: hand it over only once the job is committed.
    TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
      @Override
      public void afterCommit() {
        worker.submit(jobId);
      }
    });
  }
}
