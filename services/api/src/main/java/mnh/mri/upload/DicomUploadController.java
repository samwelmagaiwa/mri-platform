package mnh.mri.upload;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;

import java.io.IOException;
import java.util.List;

import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import mnh.mri.upload.dto.UploadResultDto;

@Tag(name = "DICOM Upload", description = "Upload DICOM files or ZIP archives to Orthanc PACS")
@SecurityRequirement(name = "bearerAuth")
@RestController
@RequestMapping("/api/v1/upload")
public class DicomUploadController {

  private final DicomUploadService uploadService;

  public DicomUploadController(DicomUploadService uploadService) {
    this.uploadService = uploadService;
  }

  @Operation(
      summary = "Upload DICOM file or ZIP archive",
      description = """
          Accepts a single .dcm/.dicom/.ima file or a .zip archive containing DICOM files.
          ZIP archives are automatically extracted; each entry is validated for the DICOM
          preamble (DICM at offset 128) before forwarding to Orthanc.
          Returns counts of uploaded, duplicate, and invalid files.
          Requires ADMIN or TECHNICIAN role.
          """)
  @ApiResponses({
      @ApiResponse(responseCode = "200", description = "Upload processed",
          content = @Content(schema = @Schema(implementation = UploadResultDto.class))),
      @ApiResponse(responseCode = "400", description = "No file provided or empty file"),
      @ApiResponse(responseCode = "403", description = "Insufficient role"),
      @ApiResponse(responseCode = "500", description = "Server error during upload"),
  })
  @PostMapping(consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
  @PreAuthorize("hasAnyRole('ADMIN','TECHNICIAN')")
  public ResponseEntity<UploadResultDto> upload(
      @RequestParam("file") MultipartFile file) {

    if (file.isEmpty()) {
      return ResponseEntity.badRequest().build();
    }

    try {
      UploadResultDto result = uploadService.upload(file);
      return ResponseEntity.ok(result);
    } catch (IOException e) {
      return ResponseEntity.internalServerError().build();
    }
  }

  @Operation(
      summary = "Upload multiple DICOM files (folder/batch)",
      description = """
          Accepts multiple files in a single multipart request (from a folder selection or
          batch upload). Each file is validated individually — DICOM magic bytes are checked
          and each file is forwarded to Orthanc. ZIP files within the batch are also extracted.
          Returns aggregated counts of uploaded, duplicate, and invalid files across all inputs.
          Requires ADMIN or TECHNICIAN role.
          """)
  @ApiResponses({
      @ApiResponse(responseCode = "200", description = "Batch processed",
          content = @Content(schema = @Schema(implementation = UploadResultDto.class))),
      @ApiResponse(responseCode = "400", description = "No files provided"),
      @ApiResponse(responseCode = "403", description = "Insufficient role"),
      @ApiResponse(responseCode = "500", description = "Server error during upload"),
  })
  @PostMapping(path = "/batch", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
  @PreAuthorize("hasAnyRole('ADMIN','TECHNICIAN')")
  public ResponseEntity<UploadResultDto> uploadBatch(
      @RequestParam("files") List<MultipartFile> files) {

    if (files == null || files.isEmpty()) {
      return ResponseEntity.badRequest().build();
    }

    try {
      UploadResultDto result = uploadService.uploadBatch(files);
      return ResponseEntity.ok(result);
    } catch (IOException e) {
      return ResponseEntity.internalServerError().build();
    }
  }
}
