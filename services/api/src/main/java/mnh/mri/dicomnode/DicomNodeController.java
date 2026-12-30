package mnh.mri.dicomnode;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import mnh.mri.dicomnode.dto.DicomNodeDto;
import mnh.mri.dicomnode.dto.EchoResultDto;
import mnh.mri.dicomnode.dto.RemoteStudyDto;
import mnh.mri.dicomnode.dto.RemoteStudyQuery;
import mnh.mri.dicomnode.dto.RetrieveJobDto;
import mnh.mri.dicomnode.dto.RetrieveSourceDto;
import mnh.mri.dicomnode.dto.SaveDicomNodeRequest;
import mnh.mri.dicomnode.dto.SendDestinationDto;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.*;

@Tag(name = "DICOM Nodes", description = "Scanners, remote PACS, workstations and printers (DICOM AE titles)")
@SecurityRequirement(name = "bearerAuth")
@RestController
@RequestMapping("/api/v1/dicom-nodes")
public class DicomNodeController {

  private final DicomNodeService service;

  public DicomNodeController(DicomNodeService service) {
    this.service = service;
  }

  @Operation(summary = "List all configured DICOM nodes",
      description = "Each node with its role and the DICOM services it may use on our PACS.")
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

  @Operation(summary = "Servers studies can be retrieved from",
      description = "Remote PACS and workstation nodes: name and location only, so radiologists and "
          + "technicians can choose one without seeing its network details.")
  @ApiResponses({
      @ApiResponse(responseCode = "200", description = "Retrieve sources"),
      @ApiResponse(responseCode = "403", description = "Admin, radiologist or technician only"),
  })
  @GetMapping("/sources")
  @PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGIST', 'TECHNICIAN')")
  public List<RetrieveSourceDto> sources() {
    return service.listRetrieveSources();
  }

  @Operation(summary = "Nodes studies can be sent to",
      description = "Every node except printers: name and location only, so radiologists and technicians "
          + "can choose a C-STORE destination without seeing its network details or permissions.")
  @ApiResponses({
      @ApiResponse(responseCode = "200", description = "Send destinations"),
      @ApiResponse(responseCode = "403", description = "Admin, radiologist or technician only"),
  })
  @GetMapping("/destinations")
  @PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGIST', 'TECHNICIAN')")
  public List<SendDestinationDto> destinations() {
    return service.listSendDestinations();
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

  @Operation(summary = "Register a DICOM node",
      description = "Permissions default from the node type (least privilege: a scanner may send "
          + "images and read its worklist, but not search or pull the archive); allow* fields override. Audited.")
  @ApiResponses({
      @ApiResponse(responseCode = "200", description = "Created"),
      @ApiResponse(responseCode = "400", description = "Validation error"),
      @ApiResponse(responseCode = "403", description = "Admin only"),
      @ApiResponse(responseCode = "502", description = "The PACS rejected the node (reason in the message)"),
  })
  @PostMapping
  @PreAuthorize("hasRole('ADMIN')")
  public DicomNodeDto create(@Valid @RequestBody SaveDicomNodeRequest req) {
    return service.save(null, req, currentUserId());
  }

  @Operation(summary = "Update (or rename) a DICOM node",
      description = "On rename the new entry is saved before the old one is removed. Audited.")
  @ApiResponses({
      @ApiResponse(responseCode = "200", description = "Updated"),
      @ApiResponse(responseCode = "400", description = "Validation error"),
      @ApiResponse(responseCode = "403", description = "Admin only"),
      @ApiResponse(responseCode = "502", description = "The PACS rejected the node (reason in the message)"),
  })
  @PutMapping("/{name}")
  @PreAuthorize("hasRole('ADMIN')")
  public DicomNodeDto update(@PathVariable String name, @Valid @RequestBody SaveDicomNodeRequest req) {
    return service.save(name, req, currentUserId());
  }

  @Operation(summary = "Delete a DICOM node", description = "Audited.")
  @ApiResponses({
      @ApiResponse(responseCode = "204", description = "Deleted"),
      @ApiResponse(responseCode = "403", description = "Admin only"),
  })
  @DeleteMapping("/{name}")
  @PreAuthorize("hasRole('ADMIN')")
  public ResponseEntity<Void> delete(@PathVariable String name) {
    service.delete(name, currentUserId());
    return ResponseEntity.noContent().build();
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

  @Operation(summary = "Search a remote PACS for studies (C-FIND)",
      description = "Only for REMOTE_PACS and WORKSTATION nodes. At least one criterion is required; "
          + "every match is returned. Each result says whether we already hold the study. Audited.")
  @ApiResponses({
      @ApiResponse(responseCode = "200", description = "Matching studies"),
      @ApiResponse(responseCode = "400", description = "No criteria, invalid criteria, or wrong node type"),
      @ApiResponse(responseCode = "404", description = "Node not found"),
      @ApiResponse(responseCode = "502", description = "The remote PACS refused or did not answer"),
  })
  @PostMapping("/{name}/query")
  @PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGIST', 'TECHNICIAN')")
  public List<RemoteStudyDto> query(@PathVariable String name, @Valid @RequestBody RemoteStudyQuery query) {
    return service.queryRemote(name, query, currentUserId());
  }

  public record RetrieveRequest(@NotBlank String studyInstanceUid) {}

  @Operation(summary = "Retrieve a study from a remote PACS",
      description = "Fetches it over the node's image streaming service when a streaming port is set, otherwise asks "
          + "the node to send it (C-MOVE). It then arrives through normal ingestion and appears on the worklist. "
          + "Returns a job to follow. Audited.")
  @ApiResponses({
      @ApiResponse(responseCode = "200", description = "Retrieval started"),
      @ApiResponse(responseCode = "400", description = "Invalid UID or wrong node type"),
      @ApiResponse(responseCode = "429", description = "Too many studies are already being fetched"),
      @ApiResponse(responseCode = "502", description = "The retrieval could not start"),
  })
  @PostMapping("/{name}/retrieve")
  @PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGIST', 'TECHNICIAN')")
  public RetrieveJobDto retrieve(@PathVariable String name, @Valid @RequestBody RetrieveRequest req) {
    return service.retrieve(name, req.studyInstanceUid(), currentUserId());
  }

  public record ReceivedRequest(@NotBlank String studyInstanceUid) {}

  public record ReceivedStudyDto(UUID studyId) {}

  @Operation(summary = "File a study that arrived from a remote PACS",
      description = "Called once a retrieval job has succeeded, so that the study can be opened at once. Returns the "
          + "platform's identifier for it. Safe to repeat. Audited.")
  @ApiResponses({
      @ApiResponse(responseCode = "200", description = "The study is on the worklist"),
      @ApiResponse(responseCode = "400", description = "Invalid UID"),
      @ApiResponse(responseCode = "404", description = "The study has not arrived"),
      @ApiResponse(responseCode = "409", description = "The study was deleted from the platform"),
      @ApiResponse(responseCode = "502", description = "The image store did not answer"),
  })
  @PostMapping("/received")
  @PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGIST', 'TECHNICIAN')")
  public ReceivedStudyDto received(@Valid @RequestBody ReceivedRequest req) {
    return new ReceivedStudyDto(service.registerReceived(req.studyInstanceUid(), currentUserId()));
  }

  @Operation(summary = "Progress of a retrieval job")
  @ApiResponses({
      @ApiResponse(responseCode = "200", description = "Job state (Pending, Running, Success, Failure…)"),
      @ApiResponse(responseCode = "404", description = "Job not found"),
  })
  @GetMapping("/jobs/{jobId}")
  @PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGIST', 'TECHNICIAN')")
  public RetrieveJobDto job(@PathVariable String jobId) {
    return service.jobStatus(jobId);
  }

  @Operation(summary = "Default permissions per node type",
      description = "Used by the admin screen to show what each type may do before saving.")
  @ApiResponses({ @ApiResponse(responseCode = "200", description = "Defaults by node type") })
  @GetMapping("/type-defaults")
  @PreAuthorize("hasRole('ADMIN')")
  public Map<DicomNodeType, DicomNodePermissions> typeDefaults() {
    Map<DicomNodeType, DicomNodePermissions> m = new java.util.EnumMap<>(DicomNodeType.class);
    for (DicomNodeType t : DicomNodeType.values()) m.put(t, t.defaults());
    return m;
  }

  private UUID currentUserId() {
    return (UUID) SecurityContextHolder.getContext().getAuthentication().getPrincipal();
  }
}
