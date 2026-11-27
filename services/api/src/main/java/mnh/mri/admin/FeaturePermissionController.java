package mnh.mri.admin;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.List;
import mnh.mri.admin.dto.FeaturePermissionDto;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/admin/feature-permissions")
@PreAuthorize("hasRole('ADMIN')")
@Tag(name = "Admin — Feature Permissions", description = "Role-feature permission matrix management (admin only)")
@SecurityRequirement(name = "bearerAuth")
public class FeaturePermissionController {

    private final FeaturePermissionService service;

    public FeaturePermissionController(FeaturePermissionService service) {
        this.service = service;
    }

    @GetMapping
    @Operation(summary = "Get all role-feature permissions")
    @ApiResponses({
        @ApiResponse(responseCode = "200", description = "Full permission matrix returned"),
        @ApiResponse(responseCode = "403", description = "Admin role required")
    })
    public ResponseEntity<List<FeaturePermissionDto>> getAll() {
        return ResponseEntity.ok(service.getAll());
    }

    @PutMapping
    @Operation(summary = "Bulk-update role-feature permissions")
    @ApiResponses({
        @ApiResponse(responseCode = "200", description = "Permissions updated, full matrix returned"),
        @ApiResponse(responseCode = "403", description = "Admin role required")
    })
    public ResponseEntity<List<FeaturePermissionDto>> updateAll(
            @RequestBody List<FeaturePermissionDto> updates) {
        return ResponseEntity.ok(service.updateAll(updates));
    }
}
