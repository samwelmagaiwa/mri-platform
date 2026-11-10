package org.example.mri.auth;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.example.mri.auth.dto.LoginRequest;
import org.example.mri.auth.dto.LoginResponse;
import org.example.mri.auth.dto.RefreshRequest;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/auth")
public class AuthController {

  private final AuthService authService;

  public AuthController(AuthService authService) {
    this.authService = authService;
  }

  @PostMapping("/login")
  public ResponseEntity<LoginResponse> login(
      @Valid @RequestBody LoginRequest request, HttpServletRequest httpRequest) {
    LoginResponse response =
        authService.login(request, getClientIp(httpRequest), httpRequest.getHeader("User-Agent"));
    return ResponseEntity.ok(response);
  }

  @PostMapping("/refresh")
  public ResponseEntity<LoginResponse> refresh(
      @Valid @RequestBody RefreshRequest request, HttpServletRequest httpRequest) {
    LoginResponse response =
        authService.refresh(request, getClientIp(httpRequest), httpRequest.getHeader("User-Agent"));
    return ResponseEntity.ok(response);
  }

  private String getClientIp(HttpServletRequest request) {
    // Respect X-Forwarded-For set by Nginx (first IP in chain is the real client)
    String forwarded = request.getHeader("X-Forwarded-For");
    if (forwarded != null && !forwarded.isBlank()) {
      return forwarded.split(",")[0].trim();
    }
    return request.getRemoteAddr();
  }
}
