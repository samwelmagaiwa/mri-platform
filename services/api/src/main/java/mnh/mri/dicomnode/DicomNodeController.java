package mnh.mri.dicomnode;

import java.util.List;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;

import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import mnh.mri.dicomnode.dto.DicomNodeDto;
import mnh.mri.dicomnode.dto.EchoResultDto;
import mnh.mri.dicomnode.dto.SaveDicomNodeRequest;

@Tag(name = "DICOM Nodes", description = "Manage DICOM AE Titles (scanners, remote PACS, printers)")
@SecurityRequirement(name = "bearerAuth")
@RestController
@RequestMapping("/api/v1/dicom-nodes")
public class DicomNodeController {

  private final DicomNodeService service;

  public DicomNodeController(DicomNodeService service) {
    this.service = service;
  }

  @Operation(summary = "List all configured DICOM nodes")
  @ApiResponses({
      @ApiResponse(responseCode = "200", description = "Node list",
          content = @Content(schema = @Schema(implementation = DicomNodeDto.class))),
      @ApiResponse(responseCode = "403", description = "Admin only"),
  })
  @GetMapping
  @PreAuthorize("hasRole('ADMIN')")
  public List<DicomNodeDto> list() {
    return service.listAll();
  }

  @Operation(summary = "Get a single DICOM node by name")
  @ApiResponses({
      @ApiResponse(responseCode = "200", description = "Node found"),
      @ApiResponse(responseCode = "404", description = "Not found"),
      @ApiResponse(responseCode = "403", description = "Admin only"),
  })
  @GetMapping("/{name}")
  @PreAuthorize("hasRole('ADMIN')")
  public ResponseEntity<DicomNodeDto> get(@PathVariable String name) {
    DicomNodeDto dto = service.get(name);
    return dto != null ? ResponseEntity.ok(dto) : ResponseEntity.notFound().build();
  }

  @Operation(summary = "Create a new DICOM node")
  @ApiResponses({
      @ApiResponse(responseCode = "200", description = "Created"),
      @ApiResponse(responseCode = "400", description = "Validation error"),
      @ApiResponse(responseCode = "403", description = "Admin only"),
  })
  @PostMapping
  @PreAuthorize("hasRole('ADMIN')")
  public ResponseEntity<DicomNodeDto> create(@Valid @RequestBody SaveDicomNodeRequest req) {
    try {
      return ResponseEntity.ok(service.save(req));
    } catch (RuntimeException e) {
      return ResponseEntity.internalServerError().build();
    }
  }

  @Operation(summary = "Update an existing DICOM node")
  @ApiResponses({
      @ApiResponse(responseCode = "200", description = "Updated"),
      @ApiResponse(responseCode = "400", description = "Validation error"),
      @ApiResponse(responseCode = "403", description = "Admin only"),
  })
  @PutMapping("/{name}")
  @PreAuthorize("hasRole('ADMIN')")
  public ResponseEntity<DicomNodeDto> update(
      @PathVariable String name,
      @Valid @RequestBody SaveDicomNodeRequest req) {
    try {
      // Allow renaming: delete old entry if name changed, create new one
      if (!name.equals(req.name())) {
        service.delete(name);
      }
      return ResponseEntity.ok(service.save(req));
    } catch (RuntimeException e) {
      return ResponseEntity.internalServerError().build();
    }
  }

  @Operation(summary = "Delete a DICOM node")
  @ApiResponses({
      @ApiResponse(responseCode = "204", description = "Deleted"),
      @ApiResponse(responseCode = "403", description = "Admin only"),
  })
  @DeleteMapping("/{name}")
  @PreAuthorize("hasRole('ADMIN')")
  public ResponseEntity<Void> delete(@PathVariable String name) {
    try {
      service.delete(name);
      return ResponseEntity.noContent().build();
    } catch (RuntimeException e) {
      return ResponseEntity.internalServerError().build();
    }
  }

  @Operation(summary = "Send C-ECHO to test connectivity with a DICOM node")
  @ApiResponses({
      @ApiResponse(responseCode = "200", description = "Echo result (check reachable field)",
          content = @Content(schema = @Schema(implementation = EchoResultDto.class))),
      @ApiResponse(responseCode = "403", description = "Admin only"),
  })
  @PostMapping("/{name}/echo")
  @PreAuthorize("hasRole('ADMIN')")
  public EchoResultDto echo(@PathVariable String name) {
    return service.echo(name);
  }
}
