package mnh.mri.notification;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.boot.autoconfigure.AutoConfigurations;
import org.springframework.boot.jackson.autoconfigure.JacksonAutoConfiguration;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.http.MediaType;
import org.springframework.http.converter.json.JacksonJsonHttpMessageConverter;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import tools.jackson.databind.json.JsonMapper;

/** The preferences endpoint, reading and writing JSON with the settings the application runs with. */
class NotificationPreferenceControllerTest {

  private final NotificationPreferenceRepository prefs = mock(NotificationPreferenceRepository.class);
  private final UUID userId = UUID.randomUUID();
  private MockMvc mvc;

  @BeforeEach
  void setUp() {
    AtomicReference<JsonMapper> mapper = new AtomicReference<>();
    new ApplicationContextRunner()
        .withConfiguration(AutoConfigurations.of(JacksonAutoConfiguration.class))
        .withPropertyValues("spring.jackson.use-jackson2-defaults=true") // as in application.yml
        .run(context -> mapper.set(context.getBean(JsonMapper.class)));
    mvc = MockMvcBuilders.standaloneSetup(new NotificationPreferenceController(prefs))
        .setMessageConverters(new JacksonJsonHttpMessageConverter(mapper.get()))
        .build();
    SecurityContextHolder.getContext()
        .setAuthentication(new UsernamePasswordAuthenticationToken(userId, null, List.of()));
    when(prefs.findById(userId)).thenReturn(Optional.empty());
    when(prefs.save(any())).thenAnswer(call -> call.getArgument(0));
  }

  @AfterEach
  void signOut() {
    SecurityContextHolder.clearContext();
  }

  @Test
  void offersNoReportSignedSetting() throws Exception {
    mvc.perform(get("/api/v1/me/notification-preferences"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.emailOnStatArrived").value(true))
        .andExpect(jsonPath("$.emailOnReportSigned").doesNotExist());
  }

  /** A browser tab opened before the upgrade still sends the whole object it was given. */
  @Test
  void savesWhatAnOlderScreenSends() throws Exception {
    mvc.perform(put("/api/v1/me/notification-preferences")
            .contentType(MediaType.APPLICATION_JSON)
            .content("""
                {"userId": "%s", "emailOnReportSigned": true, "emailOnStatArrived": false,
                 "updatedAt": "2026-12-28T10:00:00Z"}
                """.formatted(userId)))
        .andExpect(status().isOk());

    ArgumentCaptor<NotificationPreference> saved = ArgumentCaptor.forClass(NotificationPreference.class);
    verify(prefs).save(saved.capture());
    assertThat(saved.getValue().getUserId()).isEqualTo(userId);
    assertThat(saved.getValue().isEmailOnStatArrived()).isFalse();
  }
}
