package mnh.mri.config;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.boot.env.YamlPropertySourceLoader;
import org.springframework.core.env.PropertySource;
import org.springframework.core.io.ClassPathResource;

/** A server started without (or with a production) profile must not publish its API or log its SQL. */
class ProductionDefaultsTest {

  @Test
  void documentationAndSqlLoggingAreOffUnlessTheDevProfileTurnsThemOn() throws IOException {
    List<PropertySource<?>> documents =
        new YamlPropertySourceLoader().load("application", new ClassPathResource("application.yml"));
    PropertySource<?> defaults = documents.get(0);
    PropertySource<?> dev = documents.stream()
        .filter(d -> "dev".equals(String.valueOf(d.getProperty("spring.config.activate.on-profile"))))
        .findFirst().orElseThrow();

    assertThat(defaults.getProperty("springdoc.api-docs.enabled")).isEqualTo(false);
    assertThat(defaults.getProperty("springdoc.swagger-ui.enabled")).isEqualTo(false);
    assertThat(defaults.getProperty("spring.jpa.show-sql")).isEqualTo(false);
    assertThat(dev.getProperty("springdoc.api-docs.enabled")).isEqualTo(true);
  }
}
