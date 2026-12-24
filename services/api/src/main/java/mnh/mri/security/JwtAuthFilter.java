package mnh.mri.security;

import io.jsonwebtoken.Claims;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.authentication.WebAuthenticationDetailsSource;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;
import org.springframework.web.filter.OncePerRequestFilter;

@Component
public class JwtAuthFilter extends OncePerRequestFilter {

  /** Error code the clients act on by showing the change-password screen. */
  static final String PASSWORD_CHANGE_REQUIRED = "PASSWORD_CHANGE_REQUIRED";

  /** The only requests a user who still has to change their password may make (all POST). */
  private static final Set<String> ALLOWED_BEFORE_PASSWORD_CHANGE = Set.of(
      "/api/v1/auth/login",
      "/api/v1/auth/refresh",
      "/api/v1/auth/logout",
      "/api/v1/auth/change-password");

  private final JwtTokenProvider jwtProvider;

  public JwtAuthFilter(JwtTokenProvider jwtProvider) {
    this.jwtProvider = jwtProvider;
  }

  @Override
  protected void doFilterInternal(
      HttpServletRequest request, HttpServletResponse response, FilterChain chain)
      throws ServletException, IOException {

    String token = extractBearerToken(request);
    if (token != null) {
      Claims claims = jwtProvider.tryParse(token);
      if (claims != null && jwtProvider.isAccessToken(claims)) {
        if (jwtProvider.requiresPasswordChange(claims) && !isAllowedBeforePasswordChange(request)) {
          rejectUntilPasswordChanged(response);
          return;
        }
        setAuthentication(claims, request);
      }
      // Invalid token: let the request continue without authentication.
      // Spring Security will reject it at the authorization layer if the endpoint requires auth.
    }

    chain.doFilter(request, response);
  }

  private static boolean isAllowedBeforePasswordChange(HttpServletRequest request) {
    String path = request.getRequestURI().substring(request.getContextPath().length());
    return "POST".equals(request.getMethod()) && ALLOWED_BEFORE_PASSWORD_CHANGE.contains(path);
  }

  private static void rejectUntilPasswordChanged(HttpServletResponse response) throws IOException {
    // setStatus, not sendError: an error dispatch would be re-authenticated and turn into a 401
    response.setStatus(HttpServletResponse.SC_FORBIDDEN);
    response.setContentType(MediaType.APPLICATION_JSON_VALUE);
    response.getWriter().write("{\"status\":403,\"error\":\"Forbidden\",\"code\":\"" + PASSWORD_CHANGE_REQUIRED
        + "\",\"message\":\"Change your password before using the system\"}");
  }

  private String extractBearerToken(HttpServletRequest request) {
    String header = request.getHeader("Authorization");
    if (StringUtils.hasText(header) && header.startsWith("Bearer ")) {
      return header.substring(7);
    }
    // Fallback: OHIF iframe sets the JWT in a cookie (cross-port localStorage is unavailable)
    Cookie[] cookies = request.getCookies();
    if (cookies != null) {
      for (Cookie cookie : cookies) {
        if ("mri_viewer_token".equals(cookie.getName())) {
          return cookie.getValue();
        }
      }
    }
    return null;
  }

  @SuppressWarnings("unchecked")
  private void setAuthentication(Claims claims, HttpServletRequest request) {
    UUID userId = UUID.fromString(claims.getSubject());
    List<String> roles = claims.get("roles", List.class);

    List<SimpleGrantedAuthority> authorities =
        roles == null
            ? List.of()
            : roles.stream().map(r -> new SimpleGrantedAuthority("ROLE_" + r)).toList();

    var auth = new UsernamePasswordAuthenticationToken(userId, null, authorities);
    auth.setDetails(new WebAuthenticationDetailsSource().buildDetails(request));
    SecurityContextHolder.getContext().setAuthentication(auth);
  }
}
