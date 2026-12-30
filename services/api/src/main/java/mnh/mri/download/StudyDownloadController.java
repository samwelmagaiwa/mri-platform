package mnh.mri.download;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.UUID;
import mnh.mri.dicomnode.RemoteCopyService;
import mnh.mri.study.entity.Study;
import mnh.mri.study.repository.StudyRepository;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

@Tag(name = "Study Download", description = "Download a study's original DICOM images")
@SecurityRequirement(name = "bearerAuth")
@RestController
@RequestMapping("/api/v1/studies/{studyId}")
public class StudyDownloadController {

  /** archive = folder tree for PACS/workstations; dicomdir = "Download for USB/CD (ZIP)": DICOMDIR media other viewers open. */
  public enum Format { ARCHIVE, DICOMDIR }

  private final StudyRepository studyRepo;
  private final OrthancExportClient orthanc;
  private final DownloadTicketService tickets;
  private final RemoteCopyService copies;

  public StudyDownloadController(
      StudyRepository studyRepo, OrthancExportClient orthanc, DownloadTicketService tickets,
      RemoteCopyService copies) {
    this.studyRepo = studyRepo;
    this.orthanc = orthanc;
    this.tickets = tickets;
    this.copies = copies;
  }

  @Operation(summary = "Get a one-time link to download the study's DICOM images",
      description = "Returns a 60-second, single-use URL that streams the study as a ZIP from the PACS. "
          + "The images are NOT de-identified. The download is audited as STUDY_DOWNLOADED.")
  @ApiResponses({
      @ApiResponse(responseCode = "200", description = "Download link",
          content = @Content(schema = @Schema(implementation = DownloadTicketDto.class))),
      @ApiResponse(responseCode = "403", description = "Role may not export identifiable images"),
      @ApiResponse(responseCode = "404", description = "Study not found"),
      @ApiResponse(responseCode = "409", description = "Study is deleted or not yet in the PACS"),
  })
  @PostMapping("/download-ticket")
  @PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGIST', 'TECHNICIAN')")
  public DownloadTicketDto downloadTicket(
      @PathVariable UUID studyId,
      @Parameter(description = "ARCHIVE (default) or DICOMDIR")
      @RequestParam(defaultValue = "ARCHIVE") Format format,
      @AuthenticationPrincipal UUID userId) {
    Study study = studyRepo.findById(studyId)
        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Study not found"));
    if (study.getDeletedAt() != null) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, "Study is deleted");
    }
    String orthancId = study.getOrthancId();
    if (orthancId == null || orthancId.isBlank()) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, "Study images are not in the PACS yet");
    }
    copies.ensureStudy(studyId, userId);
    boolean dicomDir = format == Format.DICOMDIR;
    String ticket = tickets.issue(new DownloadTicketService.DownloadTicket(
        userId,
        fileName(study, dicomDir),
        "application/zip",
        dicomDir ? "STUDY_DOWNLOADED_DICOMDIR" : "STUDY_DOWNLOADED",
        "study",
        studyId.toString(),
        out -> orthanc.streamStudyArchive(orthancId, dicomDir, out)));
    return DownloadTicketDto.of(ticket);
  }

  /** No patient name in the file name: it ends up in Downloads folders and browser history. */
  static String fileName(Study study, boolean dicomDir) {
    String ref = study.getAccessionNumber() != null && !study.getAccessionNumber().isBlank()
        ? study.getAccessionNumber()
        : study.getId().toString().substring(0, 8);
    String safe = ref.replaceAll("[^A-Za-z0-9._-]", "_");
    return "study-" + safe + (dicomDir ? "-dicomdir" : "") + ".zip";
  }
}
