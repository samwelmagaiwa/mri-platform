package mnh.mri.dicomnode;

import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.any;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.List;
import java.util.UUID;
import mnh.mri.common.GlobalExceptionHandler;
import mnh.mri.dicomnode.dto.SendDestinationDto;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

/**
 * The real {@code @PreAuthorize} rules of the DICOM node endpoints, with the HTTP status a client gets. The service is
 * a mock, so a refused request never reaches it.
 */
class DicomNodeAccessTest {

  @Configuration
  @EnableMethodSecurity(prePostEnabled = true)
  static class MethodSecurityOnly {
    @Bean DicomNodeService nodeService() { return Mockito.mock(DicomNodeService.class); }
    @Bean DicomNodeController nodeController(DicomNodeService s) { return new DicomNodeController(s); }
  }

  private static AnnotationConfigApplicationContext ctx;
  private DicomNodeService service;
  private MockMvc mvc;

  @BeforeAll
  static void start() {
    ctx = new AnnotationConfigApplicationContext(MethodSecurityOnly.class);
  }

  @AfterAll
  static void stop() {
    ctx.close();
  }

  @BeforeEach
  void setUp() {
    service = ctx.getBean(DicomNodeService.class);
    Mockito.reset(service);
    mvc = MockMvcBuilders.standaloneSetup(ctx.getBean(DicomNodeController.class))
        .setControllerAdvice(new GlobalExceptionHandler())
        .build();
  }

  @AfterEach
  void signOut() {
    SecurityContextHolder.clearContext();
  }

  private static void signInWith(String role) {
    SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(
        UUID.randomUUID(), null, List.of(new SimpleGrantedAuthority("ROLE_" + role))));
  }

  @Test
  void theNodeListWithNetworkDetailsStaysAdminOnly() throws Exception {
    for (String role : List.of("TECHNICIAN", "RADIOLOGIST", "CLINICIAN")) {
      signInWith(role);
      mvc.perform(get("/api/v1/dicom-nodes")).andExpect(status().isForbidden());
    }
    verifyNoInteractions(service);
  }

  @Test
  void sendersGetDestinationsByNameAndLocationOnly() throws Exception {
    when(service.listSendDestinations()).thenReturn(List.of(new SendDestinationDto("CLV", "MLG")));

    for (String role : List.of("ADMIN", "TECHNICIAN", "RADIOLOGIST")) {
      signInWith(role);
      mvc.perform(get("/api/v1/dicom-nodes/destinations"))
          .andExpect(status().isOk())
          .andExpect(content().json("[{\"name\":\"CLV\",\"location\":\"MLG\"}]", true));
    }
  }

  @Test
  void whoeverMayRetrieveMayFileWhatArrivedAndNobodyElse() throws Exception {
    UUID study = UUID.randomUUID();
    when(service.registerReceived(eq("1.2.3"), any())).thenReturn(study);

    for (String role : List.of("ADMIN", "TECHNICIAN", "RADIOLOGIST")) {
      signInWith(role);
      mvc.perform(post("/api/v1/dicom-nodes/received").contentType("application/json")
              .content("{\"studyInstanceUid\":\"1.2.3\"}"))
          .andExpect(status().isOk())
          .andExpect(content().json("{\"studyId\":\"" + study + "\"}", true));
    }
    Mockito.reset(service);
    signInWith("CLINICIAN");
    mvc.perform(post("/api/v1/dicom-nodes/received").contentType("application/json")
            .content("{\"studyInstanceUid\":\"1.2.3\"}"))
        .andExpect(status().isForbidden());
    verifyNoInteractions(service);
  }

  @Test
  void othersGetNoDestinations() throws Exception {
    signInWith("CLINICIAN");
    mvc.perform(get("/api/v1/dicom-nodes/destinations")).andExpect(status().isForbidden());
    verifyNoInteractions(service);
  }
}
