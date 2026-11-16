package mnh.mri.security;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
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
 * <p>Applies only to {@code /api/v1/dicomweb/**}: a DICOMweb token can never call
 * the rest of the API. A bearer value without the prefix is left to {@link JwtAuthFilter}.
 */
@Component
public class DicomWebTokenFilter extends OncePerRequestFilter {

  static final String DICOMWEB_PREFIX = "/api/v1/dicomweb/";
  private static final String BEARER = "Bearer ";

  private final DicomWebTokenService tokenService;
  private final JwtAuthEntryPoint entryPoint;

  public DicomWebTokenFilter(DicomWebTokenService tokenService, JwtAuthEntryPoint entryPoint) {
    this.tokenService = tokenService;
    this.entryPoint = entryPoint;
  }

  @Override
  protected boolean shouldNotFilter(HttpServletRequest request) {
    return !request.getRequestURI().startsWith(DICOMWEB_PREFIX);
  }

  @Override
  protected void doFilterInternal(
      HttpServletRequest request, HttpServletResponse response, FilterChain chain)
      throws ServletException, IOException {

    String header = request.getHeader(HttpHeaders.AUTHORIZATION);
    if (header == null || !header.startsWith(BEARER + DicomWebTokenService.TOKEN_PREFIX)) {
      chain.doFilter(request, response);   // JWT or anonymous: JwtAuthFilter decides
      return;
    }

    Optional<DicomWebTokenGrant> grant = tokenService.authenticate(header.substring(BEARER.length()));
    if (grant.isEmpty()) {
      entryPoint.commence(request, response, new BadCredentialsException("Invalid DICOMweb token"));
      return;
    }

    String method = request.getMethod();
    String path = request.getRequestURI().substring(DICOMWEB_PREFIX.length() - 1);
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
    chain.doFilter(request, response);
  }

  private static String clientIp(HttpServletRequest request) {
    String forwarded = request.getHeader("X-Forwarded-For");
    if (forwarded != null && !forwarded.isBlank()) {
      return forwarded.split(",")[0].trim();
    }
    return request.getRemoteAddr();
  }
}
