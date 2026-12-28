package mnh.mri.security;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.time.Instant;
import java.util.Map;
import org.springframework.http.MediaType;
import org.springframework.security.core.AuthenticationException;
import org.springframework.security.web.AuthenticationEntryPoint;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;

@Component
public class JwtAuthEntryPoint implements AuthenticationEntryPoint {

  private final JsonMapper jsonMapper;

  public JwtAuthEntryPoint(JsonMapper jsonMapper) {
    this.jsonMapper = jsonMapper;
  }

  @Override
  public void commence(
      HttpServletRequest request,
      HttpServletResponse response,
      AuthenticationException authException)
      throws IOException {
    response.setStatus(HttpServletResponse.SC_UNAUTHORIZED);
    response.setContentType(MediaType.APPLICATION_JSON_VALUE);
    // Generic message — never reveal whether user exists or token is expired
    jsonMapper.writeValue(
        response.getOutputStream(),
        Map.of(
            "status", 401,
            "error", "Unauthorized",
            "timestamp", Instant.now().toString()));
  }
}
