package mnh.mri.auth.dto;

import java.util.List;

public record LoginResponse(
    String accessToken,
    String refreshToken,
    String tokenType,
    long expiresIn,
    String username,
    List<String> roles,
    boolean mustChangePassword) {

  public static LoginResponse of(
      String accessToken,
      String refreshToken,
      long expiresInSeconds,
      String username,
      List<String> roles,
      boolean mustChangePassword) {
    return new LoginResponse(
        accessToken, refreshToken, "Bearer", expiresInSeconds, username, roles, mustChangePassword);
  }
}
