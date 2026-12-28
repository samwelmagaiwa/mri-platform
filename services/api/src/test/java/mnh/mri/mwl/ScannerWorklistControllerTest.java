package mnh.mri.mwl;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import mnh.mri.common.GlobalExceptionHandler;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.client.ResourceAccessException;

/** The scanner worklist API, with worklist sync turned on and off ({@code mwl.enabled}). */
class ScannerWorklistControllerTest {

  private static final String SYNC = "/api/v1/scanner-worklist/sync";

  private static MockMvc mvcFor(ScannerWorklistController controller) {
    return MockMvcBuilders.standaloneSetup(controller)
        .setControllerAdvice(new GlobalExceptionHandler())
        .build();
  }

  @Test
  void withSyncTurnedOffTheApiStartsAndSyncNowSaysSo() {
    new ApplicationContextRunner()
        .withPropertyValues("mwl.enabled=false")
        .withBean(WorklistEntryService.class, () -> mock(WorklistEntryService.class))
        // the two components the property switches off, registered as component scanning would
        .withUserConfiguration(WorklistSyncJob.class, OrthancHealthService.class, ScannerWorklistController.class)
        .run(context -> {
          assertThat(context).hasNotFailed();
          assertThat(context).doesNotHaveBean(WorklistSyncJob.class);

          mvcFor(context.getBean(ScannerWorklistController.class))
              .perform(post(SYNC))
              .andExpect(status().isConflict())
              .andExpect(jsonPath("$.status").value(409))
              .andExpect(jsonPath("$.error").value("Worklist sync is turned off"));
        });
  }

  @Test
  void withSyncTurnedOnSyncNowReportsWhatChanged() {
    WorklistSyncJob job = mock(WorklistSyncJob.class);
    when(job.sync()).thenReturn(new WorklistSyncJob.Result(2, 0, 0, 0, 1, 0));

    withSyncJob(job, mvc -> mvc.perform(post(SYNC))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.imported").value(2))
        .andExpect(jsonPath("$.published").value(1)));
  }

  @Test
  void anUnreachablePacsIsReportedAsUnavailable() {
    WorklistSyncJob job = mock(WorklistSyncJob.class);
    when(job.sync()).thenThrow(new ResourceAccessException("connect timed out"));

    withSyncJob(job, mvc -> mvc.perform(post(SYNC))
        .andExpect(status().isServiceUnavailable())
        .andExpect(jsonPath("$.error").value("PACS (Orthanc) is not reachable")));
  }

  private interface Call {
    void on(MockMvc mvc) throws Exception;
  }

  private static void withSyncJob(WorklistSyncJob job, Call call) {
    new ApplicationContextRunner()
        .withBean(WorklistEntryService.class, () -> mock(WorklistEntryService.class))
        .withBean(WorklistSyncJob.class, () -> job)
        .withUserConfiguration(ScannerWorklistController.class)
        .run(context -> call.on(mvcFor(context.getBean(ScannerWorklistController.class))));
  }
}
