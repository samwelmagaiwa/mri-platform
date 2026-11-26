package mnh.mri.settings;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import mnh.mri.settings.SystemSettingsAdminService.InvalidSettingsException;
import mnh.mri.settings.SystemSettingsDtos.SettingDto;
import mnh.mri.settings.SystemSettingsDtos.UpdateSettingsRequest;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/admin/settings")
@Tag(name = "Admin — System Settings", description = "Hospital policy settings, changed without a restart")
@SecurityRequirement(name = "bearerAuth")
public class SystemSettingsController {

  private final SystemSettingsAdminService service;

  public SystemSettingsController(SystemSettingsAdminService service) {
    this.service = service;
  }

  @Operation(summary = "List hospital policy settings",
      description = "Every setting with its current value, its .env default, limits and who last changed it.")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "All settings, in page order"),
    @ApiResponse(responseCode = "403", description = "Admin role required"),
  })
  @GetMapping
  @PreAuthorize("hasRole('ADMIN')")
  public List<SettingDto> list() {
    return service.list();
  }

  @Operation(summary = "Change hospital policy settings",
      description = "Submit only the changed settings; null resets one to its default. All values are checked "
          + "first and nothing is saved if any is invalid. Takes effect immediately; every change is audited.")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "Saved; returns all settings"),
    @ApiResponse(responseCode = "400", description = "Invalid values (per-setting messages in 'fields'); nothing saved"),
    @ApiResponse(responseCode = "403", description = "Admin role required"),
  })
  @PutMapping
  @PreAuthorize("hasRole('ADMIN')")
  public List<SettingDto> update(@RequestBody UpdateSettingsRequest request, @AuthenticationPrincipal UUID userId) {
    return service.update(request.values(), userId);
  }

  @ExceptionHandler(InvalidSettingsException.class)
  public ResponseEntity<Map<String, Object>> invalid(InvalidSettingsException e) {
    return ResponseEntity.status(HttpStatus.BAD_REQUEST).body(Map.of("error", e.getMessage(), "fields", e.fields()));
  }
}
