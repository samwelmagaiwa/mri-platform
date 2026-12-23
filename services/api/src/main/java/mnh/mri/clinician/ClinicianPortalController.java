package mnh.mri.clinician;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.util.List;
import java.util.UUID;
import mnh.mri.audit.AuditService;
import mnh.mri.auth.entity.User;
import mnh.mri.auth.repository.UserRepository;
import mnh.mri.clinician.dto.GrantAccessRequest;
import mnh.mri.clinician.dto.PatientAccessDto;
import mnh.mri.clinician.entity.ClinicianPatientAccess;
import mnh.mri.clinician.repository.ClinicianPatientAccessRepository;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@Tag(name = "Clinician Portal", description = "Patient access grants for clinicians")
@SecurityRequirement(name = "bearerAuth")
public class ClinicianPortalController {

  private final ClinicianPatientAccessRepository accessRepo;
  private final UserRepository userRepo;
  private final AuditService auditService;

  public ClinicianPortalController(ClinicianPatientAccessRepository accessRepo,
      UserRepository userRepo, AuditService auditService) {
    this.accessRepo = accessRepo;
    this.userRepo = userRepo;
    this.auditService = auditService;
  }

  // ── Clinician self-service ────────────────────────────────────────────────

  @Operation(summary = "List my patient access grants",
      description = "Returns the patient IDs this clinician is authorised to view.")
  @ApiResponse(responseCode = "200", description = "Access list")
  @GetMapping("/api/v1/clinician/patients")
  @PreAuthorize("hasAnyRole('CLINICIAN', 'ADMIN')")
  public ResponseEntity<List<PatientAccessDto>> myPatients(@AuthenticationPrincipal UUID userId) {
    return ResponseEntity.ok(
        accessRepo.findByClinicianId(userId).stream().map(PatientAccessDto::from).toList());
  }

  // ── Admin management ──────────────────────────────────────────────────────

  @Operation(summary = "List all patient access grants",
      description = "Admin view of all clinician–patient access records.")
  @ApiResponse(responseCode = "200", description = "Full access list")
  @GetMapping("/api/v1/admin/clinician-access")
  @PreAuthorize("hasRole('ADMIN')")
  public ResponseEntity<List<PatientAccessDto>> allAccess() {
    return ResponseEntity.ok(
        accessRepo.findAll().stream().map(PatientAccessDto::from).toList());
  }

  @Operation(summary = "Grant patient access to a clinician")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "Access granted"),
    @ApiResponse(responseCode = "404", description = "Clinician not found"),
    @ApiResponse(responseCode = "409", description = "Access already exists"),
  })
  @PostMapping("/api/v1/admin/clinician-access")
  @PreAuthorize("hasRole('ADMIN')")
  @Transactional
  public ResponseEntity<PatientAccessDto> grantAccess(
      @Valid @RequestBody GrantAccessRequest req,
      @AuthenticationPrincipal UUID adminId) {

    User clinician = userRepo.findById(req.clinicianId())
        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Clinician not found"));

    boolean isClinician = clinician.getRoles().stream()
        .anyMatch(r -> r.getName().equals("CLINICIAN"));
    if (!isClinician) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "User is not a CLINICIAN");
    }

    // Stored without surrounding spaces: access is matched against the patient ID of the study exactly.
    String patientId = req.patientId().trim();
    if (patientId.isEmpty()) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Patient ID is empty");
    }

    if (accessRepo.findByClinicianIdAndPatientId(req.clinicianId(), patientId).isPresent()) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, "Access already granted");
    }

    ClinicianPatientAccess access = new ClinicianPatientAccess();
    access.setClinicianId(req.clinicianId());
    access.setPatientId(patientId);
    access.setGrantedBy(adminId);
    PatientAccessDto dto = PatientAccessDto.from(accessRepo.save(access));

    auditService.log("CLINICIAN_ACCESS_GRANTED", "SUCCESS", adminId, "clinician_access",
        req.clinicianId() + ":" + patientId, null, null);
    return ResponseEntity.ok(dto);
  }

  @Operation(summary = "Revoke patient access from a clinician")
  @ApiResponses({
    @ApiResponse(responseCode = "204", description = "Access revoked"),
    @ApiResponse(responseCode = "404", description = "Access record not found"),
  })
  @DeleteMapping("/api/v1/admin/clinician-access/{id}")
  @PreAuthorize("hasRole('ADMIN')")
  @Transactional
  public ResponseEntity<Void> revokeAccess(
      @PathVariable UUID id,
      @AuthenticationPrincipal UUID adminId) {

    ClinicianPatientAccess access = accessRepo.findById(id)
        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Access record not found"));
    accessRepo.delete(access);

    auditService.log("CLINICIAN_ACCESS_REVOKED", "SUCCESS", adminId, "clinician_access",
        access.getClinicianId() + ":" + access.getPatientId(), null, null);
    return ResponseEntity.noContent().build();
  }
}
