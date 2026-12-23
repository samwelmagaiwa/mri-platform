package mnh.mri.study.access;

import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import mnh.mri.clinician.repository.ClinicianPatientAccessRepository;
import mnh.mri.study.entity.Study;
import mnh.mri.study.repository.StudyRepository;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

/**
 * Which studies a signed-in user may see.
 *
 * <p>Radiology staff (administrator, radiologist, technician, head of radiology) see every study. A doctor, that is
 * a user whose only clinical role is {@code CLINICIAN}, sees only the studies of patients an administrator has
 * assigned to them (table {@code clinician_patient_access}). Every endpoint that returns or streams study data
 * (details, reports, images, AI results) asks this one class, so the rule cannot drift between endpoints.
 *
 * <p>A refused study is reported as "not found", never "forbidden", so a doctor cannot use the API to find out which
 * studies exist.
 */
@Component
public class StudyAccessPolicy {

  /** A user holding any of these is radiology staff and is never restricted, even if also a CLINICIAN. */
  private static final Set<String> STAFF_ROLES = Set.of(
      "ROLE_ADMIN", "ROLE_RADIOLOGIST", "ROLE_TECHNICIAN", "ROLE_RADIOLOGY_HOD");

  private final ClinicianPatientAccessRepository grants;
  private final StudyRepository studies;

  public StudyAccessPolicy(ClinicianPatientAccessRepository grants, StudyRepository studies) {
    this.grants = grants;
    this.studies = studies;
  }

  /** True for a doctor who is not also radiology staff: the only kind of user restricted to assigned patients. */
  public boolean isClinicianOnly(Authentication auth) {
    if (auth == null || !auth.isAuthenticated()) {
      return false;
    }
    Set<String> roles = auth.getAuthorities().stream()
        .map(GrantedAuthority::getAuthority).collect(Collectors.toSet());
    return roles.contains("ROLE_CLINICIAN") && STAFF_ROLES.stream().noneMatch(roles::contains);
  }

  public boolean isClinicianOnly() {
    return isClinicianOnly(SecurityContextHolder.getContext().getAuthentication());
  }

  /** Patient IDs assigned to this doctor. */
  public Set<String> grantedPatientIds(UUID userId) {
    return grants.findByClinicianId(userId).stream()
        .map(a -> a.getPatientId()).collect(Collectors.toUnmodifiableSet());
  }

  public boolean mayViewPatient(Authentication auth, String patientId) {
    if (!isClinicianOnly(auth)) {
      return true;
    }
    UUID userId = userId(auth);
    return userId != null && patientId != null && !patientId.isBlank()
        && grants.findByClinicianIdAndPatientId(userId, patientId).isPresent();
  }

  public boolean mayViewStudy(Authentication auth, Study study) {
    return study != null && study.getDeletedAt() == null && mayViewPatient(auth, study.getPatientId());
  }

  /** The doctor's access to a study the caller names by its DICOM Study Instance UID (the images proxy). */
  public boolean mayViewStudyUid(Authentication auth, String studyInstanceUid) {
    if (!isClinicianOnly(auth)) {
      return true;
    }
    return studyInstanceUid != null
        && studies.findFirstByStudyInstanceUidAndDeletedAtIsNull(studyInstanceUid)
            .map(s -> mayViewStudy(auth, s)).orElse(false);
  }

  /** Throws 404 when the signed-in user may not see the study; staff pass without a lookup. */
  public void requireStudy(UUID studyId) {
    Authentication auth = SecurityContextHolder.getContext().getAuthentication();
    if (!isClinicianOnly(auth)) {
      return;
    }
    if (studyId == null || !studies.findById(studyId).map(s -> mayViewStudy(auth, s)).orElse(false)) {
      throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Study not found");
    }
  }

  private static UUID userId(Authentication auth) {
    return auth != null && auth.getPrincipal() instanceof UUID id ? id : null;
  }
}
