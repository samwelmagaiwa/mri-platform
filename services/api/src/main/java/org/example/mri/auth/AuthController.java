package org.example.mri.auth;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.example.mri.auth.dto.LoginRequest;
import org.example.mri.auth.dto.LoginResponse;
import org.example.mri.auth.dto.RefreshRequest;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/auth")
@Tag(name = "Authentication", description = "Login and token refresh endpoints")
public class AuthController {

  private final AuthService authService;

  public AuthController(AuthService authService) {
    this.authService = authService;
  }

  @Operation(
      summary = "Login",
      description =
          "Authenticate with email or username and password. Returns a short-lived JWT access token "
              + "(30 min) and a refresh token (8 h). Rate-limited to 5 requests/min by Nginx.")
  @ApiResponses({
    @ApiResponse(
        responseCode = "200",
        description = "Authentication successful",
        content = @Content(schema = @Schema(implementation = LoginResponse.class))),
    @ApiResponse(responseCode = "400", description = "Validation error — missing or malformed fields"),
    @ApiResponse(responseCode = "401", description = "Invalid credentials or account locked"),
  })
  @PostMapping("/login")
  public ResponseEntity<LoginResponse> login(
      @Valid @RequestBody LoginRequest request, HttpServletRequest httpRequest) {
    LoginResponse response =
        authService.login(request, getClientIp(httpRequest), httpRequest.getHeader("User-Agent"));
    return ResponseEntity.ok(response);
  }

  @Operation(
      summary = "Refresh access token",
      description =
          "Exchange a valid refresh token for a new access token and refresh token pair. "
              + "The old refresh token is invalidated implicitly by expiry.")
  @ApiResponses({
    @ApiResponse(
        responseCode = "200",
        description = "New tokens issued",
        content = @Content(schema = @Schema(implementation = LoginResponse.class))),
    @ApiResponse(responseCode = "401", description = "Refresh token missing, expired, or invalid"),
  })
  @PostMapping("/refresh")
  public ResponseEntity<LoginResponse> refresh(
      @Valid @RequestBody RefreshRequest request, HttpServletRequest httpRequest) {
    LoginResponse response =
        authService.refresh(request, getClientIp(httpRequest), httpRequest.getHeader("User-Agent"));
    return ResponseEntity.ok(response);
  }

  private String getClientIp(HttpServletRequest request) {
    String forwarded = request.getHeader("X-Forwarded-For");
    if (forwarded != null && !forwarded.isBlank()) {
      return forwarded.split(",")[0].trim();
    }
    return request.getRemoteAddr();
  }
}
