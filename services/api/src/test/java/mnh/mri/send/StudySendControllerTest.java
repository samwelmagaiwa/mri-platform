package mnh.mri.send;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.List;
import java.util.UUID;
import mnh.mri.auth.entity.User;
import mnh.mri.study.entity.Study;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

/** What the send endpoints put on the wire: the job, never the user account or study record behind it. */
class StudySendControllerTest {

  private final StudySendService service = mock(StudySendService.class);
  private final UUID studyId = UUID.randomUUID();
  private final UUID me = UUID.randomUUID();

  @BeforeEach
  void signIn() {
    SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(me, null, List.of()));
  }

  @AfterEach
  void signOut() {
    SecurityContextHolder.clearContext();
  }

  private static StudySendJob job() {
    User user = new User();
    user.setUsername("tech1");
    user.setEmail("tech1@example.test");
    user.setPasswordHash("$2a$10$not-a-real-hash");
    Study study = new Study();
    study.setPatientName("DOE^JANE");
    StudySendJob job = new StudySendJob();
    job.setStudy(study);
    job.setNodeName("CLV");
    job.setInitiatedBy(user);
    return job;
  }

  private static void assertOnlyTheJob(String json) {
    assertThat(json).contains("\"nodeName\":\"CLV\"", "\"status\":\"PENDING\"")
        .doesNotContain("passwordHash", "not-a-real-hash", "tech1", "DOE^JANE", "initiatedBy");
  }

  @Test
  void sendAnswersWithTheJobOnly() throws Exception {
    when(service.enqueue(studyId, "CLV", me)).thenReturn(job());

    var res = MockMvcBuilders.standaloneSetup(new StudySendController(service, org.mockito.Mockito.mock(mnh.mri.dicomnode.RemoteCopyService.class))).build()
        .perform(post("/api/v1/studies/{id}/send", studyId).param("nodeName", "CLV"))
        .andExpect(status().isAccepted())
        .andReturn().getResponse();

    assertOnlyTheJob(res.getContentAsString());
  }

  @Test
  void theJobListCarriesTheJobsOnly() throws Exception {
    when(service.listByStudy(studyId)).thenReturn(List.of(job()));

    var res = MockMvcBuilders.standaloneSetup(new StudySendController(service, org.mockito.Mockito.mock(mnh.mri.dicomnode.RemoteCopyService.class))).build()
        .perform(get("/api/v1/studies/{id}/send", studyId))
        .andExpect(status().isOk())
        .andReturn().getResponse();

    assertOnlyTheJob(res.getContentAsString());
  }
}
