package mnh.mri.security;

import io.github.bucket4j.Bandwidth;
import io.github.bucket4j.Bucket;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.time.Duration;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.http.HttpStatus;
import org.springframework.lang.NonNull;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Per-user API rate limit (Bucket4j, in-memory).
 *
 * <p>Each authenticated user gets 300 tokens/minute (5/s sustained) for ordinary API calls.
 * Unauthenticated requests fall back to per-IP buckets with the same limit.
 * Returns HTTP 429 with {@code Retry-After: 60} when exhausted.
 *
 * <p>Image retrieval ({@code GET /api/v1/dicomweb/**}) has its own, larger bucket: a viewer fetches one
 * request per slice, so opening a 450-slice CT (or reformatting it as MPR) would otherwise exhaust the
 * ordinary budget and lock the user out of the rest of the API. The imaging bucket is still bounded
 * per user, so a single account cannot flood Orthanc.
 *
 * <p>Complements the nginx IP-level {@code limit_req_zone} (200r/s per IP), which
 * stops flooding from outside; this layer stops a single logged-in user from
 * starving other users on the same hospital LAN.
 */
@Component
public class RateLimitFilter extends OncePerRequestFilter {

  /** Tokens allowed per minute per identity (user or IP) for ordinary API calls. */
  private static final int TOKENS_PER_MINUTE = 300;

  /** Tokens allowed per minute per identity for DICOMweb reads (100/s sustained, ≈ 2 large CTs a minute). */
  static final int IMAGING_TOKENS_PER_MINUTE = 6000;

  private static final String DICOMWEB_PREFIX = "/api/v1/dicomweb/";

  /** One bucket per authenticated username or fallback IP address (and per traffic class). */
  private final ConcurrentHashMap<String, Bucket> buckets = new ConcurrentHashMap<>();

  @Override
  protected boolean shouldNotFilter(HttpServletRequest request) {
    String path = request.getRequestURI();
    // Exempt: health probes, Prometheus scrape, auth endpoints (nginx rate-limits those),
    // one-time download tickets, burn-agent polling, webhook ingestion, Swagger UI.
    return path.startsWith("/api/v1/health")
        || path.startsWith("/api/v1/prometheus")
        || path.startsWith("/api/v1/auth/")
        || path.startsWith("/api/v1/downloads/")
        || path.startsWith("/api/v1/burn-agent/")
        || path.startsWith("/api/v1/webhook/")
        || path.startsWith("/swagger-ui")
        || path.startsWith("/v3/api-docs");
  }

  @Override
  protected void doFilterInternal(
      @NonNull HttpServletRequest request,
      @NonNull HttpServletResponse response,
      @NonNull FilterChain chain) throws ServletException, IOException {

    boolean imaging = isImagingRead(request);
    String key = (imaging ? "imaging:" : "general:") + resolveKey(request);
    Bucket bucket = buckets.computeIfAbsent(key, k -> newBucket(imaging ? IMAGING_TOKENS_PER_MINUTE : TOKENS_PER_MINUTE));

    if (bucket.tryConsume(1)) {
      response.addHeader("X-RateLimit-Remaining", String.valueOf(bucket.getAvailableTokens()));
      chain.doFilter(request, response);
    } else {
      response.setStatus(HttpStatus.TOO_MANY_REQUESTS.value());
      response.setHeader("Retry-After", "60");
      response.setContentType("application/json");
      response.getWriter().write(
          "{\"error\":\"Too Many Requests\","
          + "\"message\":\"API rate limit exceeded. Try again in 60 seconds.\"}");
    }
  }

  /**
   * Image reads only. The raw URI must be free of dot segments and escapes: the container normalises those
   * before routing, so a crafted path could otherwise reach another endpoint with the larger budget.
   */
  static boolean isImagingRead(HttpServletRequest request) {
    String uri = request.getRequestURI();
    return "GET".equals(request.getMethod())
        && uri != null
        && uri.startsWith(DICOMWEB_PREFIX)
        && !uri.contains("/.")
        && !uri.contains("%")
        && !uri.contains("//");
  }

  private String resolveKey(HttpServletRequest request) {
    Authentication auth = SecurityContextHolder.getContext().getAuthentication();
    if (auth != null && auth.isAuthenticated()
        && !"anonymousUser".equals(String.valueOf(auth.getPrincipal()))) {
      return "user:" + auth.getName();
    }
    // X-Real-IP is set by nginx to the actual client IP (not spoofable via XFF).
    String realIp = request.getHeader("X-Real-IP");
    return "ip:" + (realIp != null ? realIp : request.getRemoteAddr());
  }

  private static Bucket newBucket(int perMinute) {
    return Bucket.builder()
        .addLimit(Bandwidth.builder()
            .capacity(perMinute)
            .refillIntervally(perMinute, Duration.ofMinutes(1))
            .build())
        .build();
  }
}
