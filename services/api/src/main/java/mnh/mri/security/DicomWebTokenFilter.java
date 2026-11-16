package mnh.mri.security;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletRequestWrapper;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.Optional;
import mnh.mri.dicom.token.DicomWebTokenGrant;
import mnh.mri.dicom.token.DicomWebTokenService;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.BadCredentialsException;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Authenticates DICOMweb tokens (prefix {@value DicomWebTokenService#TOKEN_PREFIX})
 * used by desktop viewers such as 3D Slicer.
 *
 * <p>Applies to {@code /api/v1/dicomweb/**} and the token-in-path alias
 * {@code /api/v1/dicomweb-token/{token}/...} used by DICOMwebBrowser, which has no
 * UI field for auth headers and cannot append query parameters cleanly.
 * A bearer value without the prefix is left to {@link JwtAuthFilter}.
 */
@Component
public class DicomWebTokenFilter extends OncePerRequestFilter {

  static final String DICOMWEB_PREFIX = "/api/v1/dicomweb/";
  /** Token-in-path alias for desktop viewers that cannot set auth headers. */
  static final String TOKEN_PATH_PREFIX = "/api/v1/dicomweb-token/";
  private static final String BEARER = "Bearer ";

  private final DicomWebTokenService tokenService;
  private final JwtAuthEntryPoint entryPoint;

  public DicomWebTokenFilter(DicomWebTokenService tokenService, JwtAuthEntryPoint entryPoint) {
    this.tokenService = tokenService;
    this.entryPoint = entryPoint;
  }

  @Override
  protected boolean shouldNotFilter(HttpServletRequest request) {
    String uri = request.getRequestURI();
    return !uri.startsWith(DICOMWEB_PREFIX) && !uri.startsWith(TOKEN_PATH_PREFIX);
  }

  @Override
  protected void doFilterInternal(
      HttpServletRequest request, HttpServletResponse response, FilterChain chain)
      throws ServletException, IOException {

    String uri = request.getRequestURI();
    String rawToken;
    String dicomwebPath; // path relative to /api/v1/dicomweb (starts with /)

    if (uri.startsWith(TOKEN_PATH_PREFIX)) {
      // /api/v1/dicomweb-token/{token}[/studies/...]
      String after = uri.substring(TOKEN_PATH_PREFIX.length());
      int slash = after.indexOf('/');
      rawToken = slash < 0 ? after : after.substring(0, slash);
      dicomwebPath = slash < 0 ? "/" : after.substring(slash);
    } else {
      rawToken = extractToken(request);
      dicomwebPath = uri.substring(DICOMWEB_PREFIX.length() - 1);
    }

    if (rawToken == null) {
      chain.doFilter(request, response);   // JWT or anonymous: JwtAuthFilter decides
      return;
    }

    Optional<DicomWebTokenGrant> grant = tokenService.authenticate(rawToken);
    if (grant.isEmpty()) {
      entryPoint.commence(request, response, new BadCredentialsException("Invalid DICOMweb token"));
      return;
    }

    String method = request.getMethod();
    String path = dicomwebPath;
    String ip = clientIp(request);
    String userAgent = request.getHeader(HttpHeaders.USER_AGENT);
    if (!grant.get().permits(method, path)) {
      tokenService.recordDenied(grant.get(), method, path, ip, userAgent);
      // setStatus, not sendError: an error dispatch would be re-authenticated and turn into a 401
      response.setStatus(HttpServletResponse.SC_FORBIDDEN);
      response.setContentType(MediaType.APPLICATION_JSON_VALUE);
      response.getWriter().write(
          "{\"status\":403,\"error\":\"Forbidden\",\"message\":\"Token does not allow this request\"}");
      return;
    }

    var auth = new UsernamePasswordAuthenticationToken(
        grant.get().userId(),
        null,
        grant.get().roles().stream().map(r -> new SimpleGrantedAuthority("ROLE_" + r)).toList());
    auth.setDetails(grant.get());
    SecurityContextHolder.getContext().setAuthentication(auth);

    tokenService.recordUse(grant.get(), method, path, ip, userAgent);

    // For token-in-path URLs, rewrite the request URI to /api/v1/dicomweb/... before continuing
    // so that Spring MVC dispatches to the correct DICOMweb proxy controller.
    HttpServletRequest effectiveRequest = uri.startsWith(TOKEN_PATH_PREFIX)
        ? new UriRewriteWrapper(request, DICOMWEB_PREFIX.substring(0, DICOMWEB_PREFIX.length() - 1) + dicomwebPath)
        : request;
    chain.doFilter(effectiveRequest, response);
  }

  /** Extracts the DICOMweb token from the Authorization header or the {@code access_token} query parameter (used by desktop viewers that cannot set headers). */
  private static String extractToken(HttpServletRequest request) {
    String header = request.getHeader(HttpHeaders.AUTHORIZATION);
    if (header != null && header.startsWith(BEARER + DicomWebTokenService.TOKEN_PREFIX)) {
      return header.substring(BEARER.length());
    }
    String param = request.getParameter("access_token");
    if (param != null && param.startsWith(DicomWebTokenService.TOKEN_PREFIX)) {
      return param;
    }
    return null;
  }

  private static String clientIp(HttpServletRequest request) {
    String forwarded = request.getHeader("X-Forwarded-For");
    if (forwarded != null && !forwarded.isBlank()) {
      return forwarded.split(",")[0].trim();
    }
    return request.getRemoteAddr();
  }

  /** Rewrites getRequestURI / getServletPath so Spring MVC dispatches to the DICOMweb proxy. */
  private static final class UriRewriteWrapper extends HttpServletRequestWrapper {
    private final String newUri;

    UriRewriteWrapper(HttpServletRequest request, String newUri) {
      super(request);
      this.newUri = newUri;
    }

    @Override public String getRequestURI()  { return newUri; }
    @Override public String getServletPath() { return newUri; }
    @Override public String getContextPath() { return ""; }
  }
}
