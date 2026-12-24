package mnh.mri.auth;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import java.util.UUID;
import mnh.mri.auth.dto.ChangePasswordRequest;
import mnh.mri.auth.dto.LoginRequest;
import mnh.mri.auth.dto.LoginResponse;
import mnh.mri.auth.dto.LogoutRequest;
import mnh.mri.auth.dto.RefreshRequest;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/auth")
@Tag(name = "Authentication", description = "Login, token refresh, and password management")
public class AuthController {

  private final AuthService authService;

  public AuthController(AuthService authService) {
    this.authService = authService;
  }

  @Operation(
      summary = "Login",
      description =
          "Authenticate with email or username and password. Returns JWT access token (30 min) "
              + "and refresh token (8 h). mustChangePassword=true means redirect to /change-password.")
  @ApiResponses({
    @ApiResponse(
        responseCode = "200",
        description = "Authentication successful",
        content = @Content(schema = @Schema(implementation = LoginResponse.class))),
    @ApiResponse(responseCode = "401", description = "Invalid credentials or account locked"),
  })
  @PostMapping("/login")
  public ResponseEntity<LoginResponse> login(
      @Valid @RequestBody LoginRequest request, HttpServletRequest httpRequest) {
    return ResponseEntity.ok(
        authService.login(request, getClientIp(httpRequest), httpRequest.getHeader("User-Agent")));
  }

  @Operation(summary = "Refresh access token")
  @ApiResponses({
    @ApiResponse(responseCode = "200", description = "New tokens issued"),
    @ApiResponse(responseCode = "401", description = "Refresh token missing, expired, or invalid"),
  })
  @PostMapping("/refresh")
  public ResponseEntity<LoginResponse> refresh(
      @Valid @RequestBody RefreshRequest request, HttpServletRequest httpRequest) {
    return ResponseEntity.ok(
        authService.refresh(request, getClientIp(httpRequest), httpRequest.getHeader("User-Agent")));
  }

  @Operation(
      summary = "Logout",
      description = "Revokes the supplied refresh token so it cannot be used again. "
          + "The client must also discard the access token (it remains valid until it expires).")
  @ApiResponses({
    @ApiResponse(responseCode = "204", description = "Logged out — refresh token revoked"),
    @ApiResponse(responseCode = "400", description = "Missing or malformed refresh token"),
  })
  @PostMapping("/logout")
  public ResponseEntity<Void> logout(
      @Valid @RequestBody LogoutRequest request, HttpServletRequest httpRequest) {
    authService.logout(request.refreshToken(), getClientIp(httpRequest), httpRequest.getHeader("User-Agent"));
    return ResponseEntity.noContent().build();
  }

  @Operation(
      summary = "Change password",
      description = "Change password for the authenticated user. Clears the mustChangePassword flag. "
          + "Also revokes all refresh tokens for the user.")
  @ApiResponses({
    @ApiResponse(responseCode = "204", description = "Password changed successfully"),
    @ApiResponse(responseCode = "400",
        description = "Current password is incorrect, or the new one is unchanged, too short or publicly known"),
    @ApiResponse(responseCode = "429", description = "Account locked after too many wrong passwords"),
    @ApiResponse(responseCode = "422", description = "Validation error"),
  })
  @PostMapping("/change-password")
  @SecurityRequirement(name = "bearerAuth")
  public ResponseEntity<Void> changePassword(
      @Valid @RequestBody ChangePasswordRequest request,
      @AuthenticationPrincipal UUID userId,
      HttpServletRequest httpRequest) {
    authService.changePassword(userId, request, getClientIp(httpRequest), httpRequest.getHeader("User-Agent"));
    return ResponseEntity.noContent().build();
  }

  private String getClientIp(HttpServletRequest request) {
    // X-Real-IP is set by Nginx to the genuine client address (not spoofable via the
    // request itself because Nginx overwrites it). Prefer it over X-Forwarded-For.
    String realIp = request.getHeader("X-Real-IP");
    if (realIp != null && !realIp.isBlank()) {
      return realIp.trim();
    }
    // X-Forwarded-For: take the LAST entry added by the nearest trusted proxy, not the
    // first (which the client can forge). Behind a single Nginx proxy the last value is
    // the real client IP; with multiple proxies this may still be an intermediate hop,
    // but it is never client-controlled.
    String forwarded = request.getHeader("X-Forwarded-For");
    if (forwarded != null && !forwarded.isBlank()) {
      String[] hops = forwarded.split(",");
      return hops[hops.length - 1].trim();
    }
    return request.getRemoteAddr();
  }
}
