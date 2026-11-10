package mnh.mri.assignment;

import java.util.UUID;
import mnh.mri.assignment.dto.AssignRequest;
import mnh.mri.assignment.dto.AssignmentDto;
import mnh.mri.assignment.entity.Assignment;
import mnh.mri.assignment.repository.AssignmentRepository;
import mnh.mri.audit.AuditService;
import mnh.mri.auth.entity.User;
import mnh.mri.auth.repository.UserRepository;
import mnh.mri.study.entity.Study;
import mnh.mri.study.entity.StudyStatus;
import mnh.mri.study.repository.StudyRepository;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class AssignmentService {

  private final AssignmentRepository assignmentRepo;
  private final StudyRepository studyRepo;
  private final UserRepository userRepo;
  private final AuditService auditService;

  public AssignmentService(
      AssignmentRepository assignmentRepo,
      StudyRepository studyRepo,
      UserRepository userRepo,
      AuditService auditService) {
    this.assignmentRepo = assignmentRepo;
    this.studyRepo = studyRepo;
    this.userRepo = userRepo;
    this.auditService = auditService;
  }

  @Transactional(readOnly = true)
  public AssignmentDto getActiveAssignment(UUID studyId) {
    return assignmentRepo
        .findByStudyIdAndActiveTrue(studyId)
        .map(AssignmentDto::from)
        .orElseThrow(
            () -> new ResponseStatusException(HttpStatus.NOT_FOUND, "No active assignment"));
  }

  @Transactional
  public AssignmentDto assign(UUID studyId, AssignRequest request, UUID actorId) {
    Study study =
        studyRepo
            .findById(studyId)
            .orElseThrow(
                () -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Study not found"));

    User assignedTo =
        userRepo
            .findById(request.assignedToId())
            .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));

    User assignedBy =
        userRepo
            .findById(actorId)
            .orElseThrow(
                () ->
                    new ResponseStatusException(
                        HttpStatus.INTERNAL_SERVER_ERROR, "Actor not found"));

    // Deactivate any existing active assignment before creating a new one
    assignmentRepo.deactivateForStudy(studyId);

    Assignment assignment = new Assignment();
    assignment.setStudy(study);
    assignment.setAssignedTo(assignedTo);
    assignment.setAssignedBy(assignedBy);
    assignment.setDueAt(request.dueAt());
    assignment.setNotes(request.notes());

    study.setStatus(StudyStatus.ASSIGNED);
    studyRepo.save(study);

    Assignment saved = assignmentRepo.save(assignment);
    auditService.log(
        "STUDY_ASSIGNED", "SUCCESS", actorId, "study", studyId.toString(), null, null);
    return AssignmentDto.from(saved);
  }

  @Transactional
  public void unassign(UUID studyId, UUID actorId) {
    int updated = assignmentRepo.deactivateForStudy(studyId);
    if (updated == 0) {
      throw new ResponseStatusException(HttpStatus.NOT_FOUND, "No active assignment to remove");
    }
    Study study =
        studyRepo
            .findById(studyId)
            .orElseThrow(
                () -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Study not found"));
    study.setStatus(StudyStatus.RECEIVED);
    studyRepo.save(study);
    auditService.log(
        "STUDY_UNASSIGNED", "SUCCESS", actorId, "study", studyId.toString(), null, null);
  }
}
