package mnh.mri.admin;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.List;
import mnh.mri.admin.dto.OrthancStudyPreviewDto;
import mnh.mri.admin.dto.SelectiveSyncRequest;
import mnh.mri.admin.dto.SyncResultDto;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/admin/pacs")
@Tag(name = "Admin — PACS", description = "Administrative operations for PACS synchronisation")
@SecurityRequirement(name = "bearerAuth")
public class OrthancSyncController {

  private final OrthancSyncService syncService;

  public OrthancSyncController(OrthancSyncService syncService) {
    this.syncService = syncService;
  }

  @Operation(
      summary = "Search studies in Orthanc by patient name",
      description =
          "Queries Orthanc for studies matching the given patient name (wildcard). "
              + "Returns a preview list including whether each study is already imported. "
              + "Requires ADMIN role.")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "List of matching studies from Orthanc"),
    @ApiResponse(responseCode = "502", description = "Cannot reach Orthanc PACS"),
  })
  @GetMapping("/search")
  @PreAuthorize("hasRole('ADMIN')")
  public ResponseEntity<List<OrthancStudyPreviewDto>> search(
      @Parameter(description = "Patient name to search (partial match, case-insensitive)")
      @RequestParam(required = false) String q) {
    try {
      return ResponseEntity.ok(syncService.search(q));
    } catch (RuntimeException e) {
      return ResponseEntity.status(502).build();
    }
  }

  @Operation(
      summary = "Sync all studies from Orthanc",
      description =
          "Fetches all study IDs from Orthanc and registers any not yet in the platform DB. "
              + "Skips studies that already exist. Idempotent. Requires ADMIN role.")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "Sync complete — counts in response body"),
    @ApiResponse(responseCode = "502", description = "Cannot reach Orthanc PACS"),
  })
  @PostMapping("/sync")
  @PreAuthorize("hasRole('ADMIN')")
  public ResponseEntity<SyncResultDto> sync() {
    try {
      return ResponseEntity.ok(syncService.syncAll());
    } catch (RuntimeException e) {
      return ResponseEntity.status(502).build();
    }
  }

  @Operation(
      summary = "Import selected studies from Orthanc",
      description =
          "Registers the given Orthanc study IDs in the platform DB. "
              + "Skips any that are already imported. Requires ADMIN role.")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "Import complete — counts in response body"),
    @ApiResponse(responseCode = "400", description = "No study IDs provided"),
    @ApiResponse(responseCode = "502", description = "Cannot reach Orthanc PACS"),
  })
  @PostMapping("/sync/selected")
  @PreAuthorize("hasRole('ADMIN')")
  public ResponseEntity<SyncResultDto> syncSelected(@RequestBody SelectiveSyncRequest request) {
    if (request.orthancIds() == null || request.orthancIds().isEmpty()) {
      return ResponseEntity.badRequest().build();
    }
    try {
      return ResponseEntity.ok(syncService.syncSelected(request.orthancIds()));
    } catch (RuntimeException e) {
      return ResponseEntity.status(502).build();
    }
  }
}
