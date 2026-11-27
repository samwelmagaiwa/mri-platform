package mnh.mri.common;

import jakarta.servlet.http.HttpServletRequest;

/** Caller details recorded in the audit log. */
public final class ClientInfo {

  private ClientInfo() {}

  /**
   * The client address for the audit log. Prefers X-Real-IP, which the edge nginx overwrites with
   * the address it saw. Otherwise uses the LAST X-Forwarded-For hop, the one the nearest proxy
   * added. The first hop is whatever the client sent and can be forged. Falls back to the socket
   * peer.
   */
  public static String ip(HttpServletRequest request) {
    String realIp = request.getHeader("X-Real-IP");
    if (realIp != null && !realIp.isBlank()) {
      return realIp.trim();
    }
    String forwarded = request.getHeader("X-Forwarded-For");
    if (forwarded != null && !forwarded.isBlank()) {
      String[] hops = forwarded.split(",");
      return hops[hops.length - 1].trim();
    }
    return request.getRemoteAddr();
  }

  public static String userAgent(HttpServletRequest request) {
    return request.getHeader("User-Agent");
  }
}
