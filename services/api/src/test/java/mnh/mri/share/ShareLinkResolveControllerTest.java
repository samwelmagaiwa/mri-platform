package mnh.mri.share;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.BDDMockito.given;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.server.ResponseStatusException;

/** The request contract of {@code POST /api/v1/share-links/resolve} (roles are enforced by the method security, not here). */
class ShareLinkResolveControllerTest {

  private final StudyShareLinkService service = mock(StudyShareLinkService.class);
  private final UUID userId = UUID.randomUUID();
  private MockMvc mvc;

  @BeforeEach
  void setUp() {
    SecurityContextHolder.getContext()
        .setAuthentication(new UsernamePasswordAuthenticationToken(userId, null, List.of()));
    mvc = MockMvcBuilders.standaloneSetup(new ShareLinkResolveController(service)).build();
  }

  @AfterEach
  void tearDown() {
    SecurityContextHolder.clearContext();
  }

  private org.springframework.test.web.servlet.ResultActions resolve(String body) throws Exception {
    return mvc.perform(post("/api/v1/share-links/resolve").contentType(MediaType.APPLICATION_JSON).content(body));
  }

  @Test
  void returnsTheStudyForAValidToken() throws Exception {
    UUID studyId = UUID.randomUUID();
    given(service.resolve("g6afO0GvRqCPUOG9kM3-E5NBDyqdog0wUeYZQKp_", userId)).willReturn(studyId);

    resolve("{\"token\":\"g6afO0GvRqCPUOG9kM3-E5NBDyqdog0wUeYZQKp_\"}")
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.studyId").value(studyId.toString()));
  }

  @Test
  void rejectsAnythingThatIsNotAShareTokenBeforeLookingItUp() throws Exception {
    for (String bad : new String[] {"", " ", "has space", "../../etc/passwd", "tok%20en", "a".repeat(129), "tok;DROP"}) {
      resolve("{\"token\":\"" + bad + "\"}").andExpect(status().isBadRequest());
    }
    resolve("{}").andExpect(status().isBadRequest());
    verify(service, never()).resolve(any(), any());
  }

  @Test
  void passesOnWhatTheServiceRefuses() throws Exception {
    given(service.resolve(eq("an_expired_token"), any())).willThrow(new ResponseStatusException(HttpStatus.GONE, "expired"));
    given(service.resolve(eq("an_unknown_token"), any())).willThrow(new ResponseStatusException(HttpStatus.NOT_FOUND, "nope"));

    resolve("{\"token\":\"an_expired_token\"}").andExpect(status().isGone());
    resolve("{\"token\":\"an_unknown_token\"}").andExpect(status().isNotFound());
  }
}
