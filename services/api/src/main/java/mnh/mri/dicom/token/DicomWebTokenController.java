package mnh.mri.dicom.token;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import java.util.List;
import java.util.UUID;
import mnh.mri.dicom.token.dto.CreateDicomWebTokenRequest;
import mnh.mri.dicom.token.dto.DicomWebTokenDto;
import mnh.mri.dicom.token.dto.IssuedDicomWebTokenDto;
import mnh.mri.dicom.token.dto.SlicerLaunchRequest;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@Tag(name = "DICOMweb Tokens",
    description = "Tokens that let desktop viewers such as 3D Slicer use the DICOMweb endpoint")
@SecurityRequirement(name = "bearerAuth")
@RestController
@RequestMapping("/api/v1/dicomweb-tokens")
@PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGIST', 'RADIOLOGY_HOD')")
public class DicomWebTokenController {

  private final DicomWebTokenService service;

  public DicomWebTokenController(DicomWebTokenService service) {
    this.service = service;
  }

  @Operation(summary = "List my active DICOMweb tokens",
      description = "Personal tokens that are neither expired nor revoked. Secrets are never returned.")
  @ApiResponses({
      @ApiResponse(responseCode = "200", description = "Token list",
          content = @Content(schema = @Schema(implementation = DicomWebTokenDto.class))),
      @ApiResponse(responseCode = "401", description = "Not authenticated"),
      @ApiResponse(responseCode = "403", description = "Role may not use desktop viewers"),
  })
  @GetMapping
  public List<DicomWebTokenDto> list(@AuthenticationPrincipal UUID userId) {
    return service.listPersonal(userId);
  }

  @Operation(summary = "Create a personal DICOMweb token",
      description = "Returns the token secret once. It works only on /api/v1/dicomweb/**: "
          + "reading any study, and storing new instances (STOW-RS).")
  @ApiResponses({
      @ApiResponse(responseCode = "201", description = "Token issued",
          content = @Content(schema = @Schema(implementation = IssuedDicomWebTokenDto.class))),
      @ApiResponse(responseCode = "400", description = "Validation error"),
      @ApiResponse(responseCode = "403", description = "Role may not use desktop viewers"),
      @ApiResponse(responseCode = "409", description = "Too many active tokens"),
  })
  @PostMapping
  public ResponseEntity<IssuedDicomWebTokenDto> create(
      @Valid @RequestBody CreateDicomWebTokenRequest request,
      @AuthenticationPrincipal UUID userId,
      HttpServletRequest http) {
    return ResponseEntity.status(HttpStatus.CREATED)
        .body(service.createPersonal(userId, request, clientIp(http), http.getHeader("User-Agent")));
  }

  @Operation(summary = "Create a one-study token to open a study in 3D Slicer",
      description = "Read-only, valid for one hour, limited to the given study — and, when "
          + "`seriesUids` is given, to those series only (the series list Slicer receives is "
          + "filtered, so it downloads nothing else).")
  @ApiResponses({
      @ApiResponse(responseCode = "201", description = "Launch token issued",
          content = @Content(schema = @Schema(implementation = IssuedDicomWebTokenDto.class))),
      @ApiResponse(responseCode = "400", description = "Invalid series UID"),
      @ApiResponse(responseCode = "403", description = "Role may not use desktop viewers"),
      @ApiResponse(responseCode = "404", description = "Study not found"),
      @ApiResponse(responseCode = "409", description = "Study has no StudyInstanceUID yet"),
  })
  @PostMapping("/slicer-launch")
  public ResponseEntity<IssuedDicomWebTokenDto> slicerLaunch(
      @Valid @RequestBody SlicerLaunchRequest request,
      @AuthenticationPrincipal UUID userId,
      HttpServletRequest http) {
    return ResponseEntity.status(HttpStatus.CREATED)
        .body(service.createLaunch(userId, request.studyId(), request.seriesUids(),
            clientIp(http), http.getHeader("User-Agent")));
  }

  @Operation(summary = "Revoke one of my DICOMweb tokens")
  @ApiResponses({
      @ApiResponse(responseCode = "204", description = "Revoked"),
      @ApiResponse(responseCode = "403", description = "Role may not use desktop viewers"),
      @ApiResponse(responseCode = "404", description = "No such token for this user"),
  })
  @DeleteMapping("/{id}")
  public ResponseEntity<Void> revoke(
      @PathVariable UUID id, @AuthenticationPrincipal UUID userId, HttpServletRequest http) {
    service.revoke(userId, id, clientIp(http), http.getHeader("User-Agent"));
    return ResponseEntity.noContent().build();
  }

  static String clientIp(HttpServletRequest request) {
    String forwarded = request.getHeader("X-Forwarded-For");
    if (forwarded != null && !forwarded.isBlank()) {
      return forwarded.split(",")[0].trim();
    }
    return request.getRemoteAddr();
  }
}
