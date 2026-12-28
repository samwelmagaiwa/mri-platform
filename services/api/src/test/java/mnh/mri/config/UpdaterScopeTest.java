package mnh.mri.config;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.io.Reader;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.yaml.snakeyaml.Yaml;

/** The server is shared with other applications, so the updater must be limited to this platform's own images. */
class UpdaterScopeTest {

  private static final Path COMPOSE = Path.of("..", "..", "docker-compose.yml");

  @Test
  @SuppressWarnings("unchecked")
  void theUpdaterWatchesExactlyThisPlatformsOwnImages() throws IOException {
    Map<String, Map<String, Object>> services;
    try (Reader reader = Files.newBufferedReader(COMPOSE)) {
      Map<String, Object> compose = new Yaml().load(reader);
      services = (Map<String, Map<String, Object>>) compose.get("services");
    }
    List<Object> ownContainers = services.values().stream()
        .filter(s -> String.valueOf(s.get("image")).startsWith("samwelmagaiwa/mri-platform:"))
        .map(s -> s.get("container_name"))
        .toList();

    assertThat(ownContainers).isNotEmpty().doesNotContainNull();
    assertThat((List<Object>) services.get("watchtower").get("command"))
        .containsExactlyInAnyOrderElementsOf(ownContainers);
  }
}
