package mnh.mri.config;

import io.swagger.v3.oas.annotations.enums.SecuritySchemeIn;
import io.swagger.v3.oas.annotations.enums.SecuritySchemeType;
import io.swagger.v3.oas.annotations.security.SecurityScheme;
import io.swagger.v3.oas.models.OpenAPI;
import io.swagger.v3.oas.models.info.Contact;
import io.swagger.v3.oas.models.info.Info;
import io.swagger.v3.oas.models.info.License;
import io.swagger.v3.oas.models.servers.Server;
import java.util.List;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * Springdoc OpenAPI configuration.
 *
 * Swagger UI : /swagger-ui/index.html
 * API docs   : /v3/api-docs
 *
 * RULE: every new @RestController endpoint MUST carry @Operation + @ApiResponse annotations.
 * This is enforced by code review — do not ship endpoints without documentation.
 */
@Configuration
@SecurityScheme(
    name = "bearerAuth",
    type = SecuritySchemeType.HTTP,
    scheme = "bearer",
    bearerFormat = "JWT",
    in = SecuritySchemeIn.HEADER,
    description = "JWT access token obtained from POST /api/v1/auth/login")
public class OpenApiConfig {

  @Value("${server.port:8080}")
  private int serverPort;

  @Bean
  public OpenAPI openApi() {
    return new OpenAPI()
        .info(
            new Info()
                .title("MRI Image Review and Analysis Platform — API")
                .description(
                    """
                    REST API for the MRI Image Review and Analysis Platform at \
                    Muhimbili-Mloganzila National Hospital, Tanzania.

                    **Authentication**: obtain a JWT from `POST /api/v1/auth/login`, \
                    then pass it as `Authorization: Bearer <token>` on every protected endpoint.

                    **Compliance**: Tanzania PDPA 2022 · TFDA medical device software.
                    All AI outputs are advisory only — a radiologist must confirm every result.
                    """)
                .version("1.0.0")
                .contact(
                    new Contact()
                        .name("MRI Platform Team")
                        .email("admin@hospital.local"))
                .license(new License().name("Internal use only")))
        .servers(List.of(new Server().url("http://localhost:" + serverPort).description("Dev")));
  }
}
