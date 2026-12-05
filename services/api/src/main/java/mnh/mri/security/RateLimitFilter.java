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
 * <p>Each authenticated user gets 300 tokens/minute (5/s sustained).
 * Unauthenticated requests fall back to per-IP buckets with the same limit.
 * Returns HTTP 429 with {@code Retry-After: 60} when exhausted.
 *
 * <p>Complements the nginx IP-level {@code limit_req_zone} (200r/s per IP), which
 * stops flooding from outside; this layer stops a single logged-in user from
 * starving other users on the same hospital LAN.
 */
@Component
public class RateLimitFilter extends OncePerRequestFilter {

  /** Tokens allowed per minute per identity (user or IP). */
  private static final int TOKENS_PER_MINUTE = 300;

  /** One bucket per authenticated username or fallback IP address. */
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

    String key = resolveKey(request);
    Bucket bucket = buckets.computeIfAbsent(key, k -> newBucket());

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

  private static Bucket newBucket() {
    return Bucket.builder()
        .addLimit(Bandwidth.builder()
            .capacity(TOKENS_PER_MINUTE)
            .refillIntervally(TOKENS_PER_MINUTE, Duration.ofMinutes(1))
            .build())
        .build();
  }
}
