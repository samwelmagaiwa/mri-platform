package mnh.mri.common;

import jakarta.servlet.http.HttpServletRequest;

/** Caller details recorded in the audit log. */
public final class ClientInfo {

  private ClientInfo() {}

  /** First address in X-Forwarded-For (set by the edge Nginx), else the socket peer. */
  public static String ip(HttpServletRequest request) {
    String forwarded = request.getHeader("X-Forwarded-For");
    if (forwarded != null && !forwarded.isBlank()) {
      return forwarded.split(",")[0].trim();
    }
    return request.getRemoteAddr();
  }

  public static String userAgent(HttpServletRequest request) {
    return request.getHeader("User-Agent");
  }
}
