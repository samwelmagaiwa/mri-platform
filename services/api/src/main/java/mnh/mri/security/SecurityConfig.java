package mnh.mri.security;

import jakarta.servlet.DispatcherType;
import java.util.List;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.security.authentication.AuthenticationManager;
import org.springframework.security.config.annotation.authentication.configuration.AuthenticationConfiguration;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;
import org.springframework.security.web.header.writers.ReferrerPolicyHeaderWriter;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;

@Configuration
@EnableWebSecurity
@EnableMethodSecurity(prePostEnabled = true)
public class SecurityConfig {

  /**
   * The roles that may use the application. An account holding none of them (for example one left with only a retired
   * role) can sign out and change its password, and nothing else.
   */
  static final String[] APPLICATION_ROLES =
      {"ADMIN", "RADIOLOGIST", "RADIOLOGY_HOD", "TECHNICIAN", "CLINICIAN"};

  private final JwtAuthFilter jwtAuthFilter;
  private final DicomWebTokenFilter dicomWebTokenFilter;
  private final JwtAuthEntryPoint jwtAuthEntryPoint;
  private final RateLimitFilter rateLimitFilter;

  @Value("${cors.allowed-origins:http://localhost:4200}")
  private List<String> allowedOrigins;

  public SecurityConfig(
      JwtAuthFilter jwtAuthFilter,
      DicomWebTokenFilter dicomWebTokenFilter,
      JwtAuthEntryPoint jwtAuthEntryPoint,
      RateLimitFilter rateLimitFilter) {
    this.jwtAuthFilter = jwtAuthFilter;
    this.dicomWebTokenFilter = dicomWebTokenFilter;
    this.jwtAuthEntryPoint = jwtAuthEntryPoint;
    this.rateLimitFilter = rateLimitFilter;
  }

  @Bean
  public SecurityFilterChain filterChain(HttpSecurity http) throws Exception {
    http
        // ── CSRF disabled: stateless JWT, tokens in Authorization header not cookies ──
        .csrf(AbstractHttpConfigurer::disable)

        // ── CORS ───────────────────────────────────────────────────────────────────
        .cors(cors -> cors.configurationSource(corsConfigurationSource()))

        // ── Session: stateless, no HttpSession created ──────────────────────────
        .sessionManagement(sm -> sm.sessionCreationPolicy(SessionCreationPolicy.STATELESS))

        // ── Security headers ─────────────────────────────────────────────────────
        .headers(h -> h
            .frameOptions(fo -> fo.deny())
            .xssProtection(xss -> xss.disable()) // CSP in Nginx is more effective
            .contentTypeOptions(cto -> {})
            .referrerPolicy(rp -> rp.policy(ReferrerPolicyHeaderWriter.ReferrerPolicy.NO_REFERRER))
            .httpStrictTransportSecurity(hsts -> hsts
                .includeSubDomains(true)
                .maxAgeInSeconds(31536000)))

        // ── Authorization rules ───────────────────────────────────────────────────
        .authorizeHttpRequests(auth -> auth
            // Streamed responses (CSV export, downloads, SSE) finish on an ASYNC dispatch that
            // carries no JWT; the original REQUEST dispatch was already authorised.
            .dispatcherTypeMatchers(DispatcherType.ASYNC).permitAll()
            .requestMatchers(HttpMethod.POST, "/api/v1/auth/login").permitAll()
            .requestMatchers(HttpMethod.POST, "/api/v1/auth/refresh").permitAll()
            .requestMatchers(HttpMethod.GET,  "/api/v1/health").permitAll()
            // Prometheus scrape: internal Docker network only — nginx returns 404 for this
            // path, and the API port is published on 127.0.0.1 only.
            .requestMatchers(HttpMethod.GET,  "/api/v1/prometheus").permitAll()
            // QR code on printed reports: authenticity check needs no login
            .requestMatchers(HttpMethod.GET,  "/api/v1/public/reports/*/verification").permitAll()
            // Critical-result acknowledgement link emailed to the clinician
            // (256-bit token in the link is the authorisation; expires after 7 days)
            .requestMatchers(HttpMethod.GET,  "/api/v1/public/critical-results/acknowledge").permitAll()
            .requestMatchers(HttpMethod.POST, "/api/v1/public/critical-results/acknowledge").permitAll()
            // One-time download tickets (the ticket itself is the credential, 60 s, single use)
            .requestMatchers(HttpMethod.GET,  "/api/v1/downloads/*").permitAll()
            // Orthanc webhook: called from internal network, not by browser users
            .requestMatchers(HttpMethod.POST, "/api/v1/webhook/orthanc").permitAll()
            // Burn stations (Windows burn agent): BurnAgentController checks X-Burn-Agent-Key
            .requestMatchers("/api/v1/burn-agent/**").permitAll()
            // Swagger UI + OpenAPI spec — accessible without auth (internal network only)
            .requestMatchers("/swagger-ui/**", "/swagger-ui.html", "/v3/api-docs/**").permitAll()
            // Any signed-in account may end its session or change its password
            .requestMatchers(HttpMethod.POST, "/api/v1/auth/logout", "/api/v1/auth/change-password").authenticated()
            // Everything else (includes /dicomweb/**) needs one of the application's roles; endpoints narrow this
            // further with @PreAuthorize
            .anyRequest().hasAnyRole(APPLICATION_ROLES))

        // ── 401 handler: returns JSON, not a redirect to /login ──────────────────
        .exceptionHandling(ex -> ex.authenticationEntryPoint(jwtAuthEntryPoint))

        // ── JWT filter runs before Spring's UsernamePasswordAuthenticationFilter ──
        .addFilterBefore(jwtAuthFilter, UsernamePasswordAuthenticationFilter.class)

        // ── Desktop-viewer tokens (3D Slicer), honoured on /api/v1/dicomweb/** only ──
        .addFilterBefore(dicomWebTokenFilter, JwtAuthFilter.class)

        // ── Per-user rate limiting (Bucket4j): runs after JWT so we know who the user is ──
        .addFilterAfter(rateLimitFilter, JwtAuthFilter.class);

    return http.build();
  }

  @Bean
  public PasswordEncoder passwordEncoder() {
    // Strength 12: ~300ms per hash — strong enough against brute force, fast enough for UX
    return new BCryptPasswordEncoder(12);
  }

  @Bean
  public AuthenticationManager authenticationManager(AuthenticationConfiguration config)
      throws Exception {
    return config.getAuthenticationManager();
  }

  @Bean
  public CorsConfigurationSource corsConfigurationSource() {
    CorsConfiguration config = new CorsConfiguration();
    config.setAllowedOrigins(allowedOrigins);
    config.setAllowedMethods(List.of("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"));
    config.setAllowedHeaders(List.of("Authorization", "Content-Type", "X-Requested-With"));
    config.setExposedHeaders(List.of("Authorization"));
    config.setAllowCredentials(false); // No cookies — tokens in Authorization header
    config.setMaxAge(3600L);
    var source = new UrlBasedCorsConfigurationSource();
    source.registerCorsConfiguration("/api/**", config);
    return source;
  }
}
