package mnh.mri.admin;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.util.List;
import java.util.UUID;
import mnh.mri.admin.dto.CreateUserRequest;
import mnh.mri.admin.dto.UpdateUserRequest;
import mnh.mri.admin.dto.UserSummaryDto;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/admin/users")
@PreAuthorize("hasRole('ADMIN')")
@Tag(name = "Admin — Users", description = "User account management (admin only)")
@SecurityRequirement(name = "bearerAuth")
public class UserManagementController {

  private final UserManagementService userManagementService;

  public UserManagementController(UserManagementService userManagementService) {
    this.userManagementService = userManagementService;
  }

  @Operation(summary = "List all users")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "User list"),
    @ApiResponse(responseCode = "403", description = "Admin role required"),
  })
  @GetMapping
  public ResponseEntity<List<UserSummaryDto>> listUsers() {
    return ResponseEntity.ok(userManagementService.listUsers());
  }

  @Operation(summary = "Get user by ID")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "User"),
    @ApiResponse(responseCode = "404", description = "User not found"),
  })
  @GetMapping("/{id}")
  public ResponseEntity<UserSummaryDto> getUser(@PathVariable UUID id) {
    return ResponseEntity.ok(userManagementService.getUser(id));
  }

  @Operation(
      summary = "Create user",
      description =
          "Creates a new active user. mustChangePassword is set to true — the user must change "
              + "their password on first login.")
  @ApiResponses({
    @ApiResponse(responseCode = "201", description = "User created"),
    @ApiResponse(responseCode = "409", description = "Username or email already exists"),
  })
  @PostMapping
  public ResponseEntity<UserSummaryDto> createUser(
      @Valid @RequestBody CreateUserRequest request,
      @AuthenticationPrincipal UUID adminId) {
    return ResponseEntity.status(HttpStatus.CREATED)
        .body(userManagementService.createUser(request, adminId));
  }

  @Operation(
      summary = "Update user",
      description = "Activate/deactivate a user or change their roles. Prevents deactivating the last admin.")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "User updated"),
    @ApiResponse(responseCode = "409", description = "Cannot deactivate last active admin"),
  })
  @PatchMapping("/{id}")
  public ResponseEntity<UserSummaryDto> updateUser(
      @PathVariable UUID id,
      @RequestBody UpdateUserRequest request,
      @AuthenticationPrincipal UUID adminId) {
    return ResponseEntity.ok(userManagementService.updateUser(id, request, adminId));
  }
}
