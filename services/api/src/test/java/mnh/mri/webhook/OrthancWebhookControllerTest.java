package mnh.mri.webhook;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

import mnh.mri.study.StudyIngestionService;
import mnh.mri.webhook.dto.OrthancWebhookPayload;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;

class OrthancWebhookControllerTest {

  private static final String SECRET = "a".repeat(64);
  private static final OrthancWebhookPayload STUDY_EVENT =
      new OrthancWebhookPayload("orthanc-study-1", "/studies/orthanc-study-1", "Study");

  private StudyIngestionService ingestionService;
  private OrthancWebhookController controller;

  @BeforeEach
  void setUp() {
    ingestionService = mock(StudyIngestionService.class);
    controller = new OrthancWebhookController(ingestionService, SECRET);
  }

  @Test
  void rejectsRequestWithoutSecret() {
    ResponseEntity<Void> res = controller.onStableStudy(null, STUDY_EVENT);

    assertThat(res.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
    verify(ingestionService, never()).ingestAsync(anyString());
  }

  @Test
  void rejectsRequestWithWrongSecret() {
    ResponseEntity<Void> res = controller.onStableStudy("b".repeat(64), STUDY_EVENT);

    assertThat(res.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
    verify(ingestionService, never()).ingestAsync(anyString());
  }

  @Test
  void acknowledgesImmediatelyAndIngestsInBackground() {
    ResponseEntity<Void> res = controller.onStableStudy(SECRET, STUDY_EVENT);

    assertThat(res.getStatusCode()).isEqualTo(HttpStatus.ACCEPTED);
    verify(ingestionService).ingestAsync("orthanc-study-1");
    // Synchronous ingestion would call back into Orthanc while its Lua hook is blocked.
    verify(ingestionService, never()).ingest(anyString());
  }

  @Test
  void ignoresNonStudyEvents() {
    var seriesEvent = new OrthancWebhookPayload("series-1", "/series/series-1", "Series");

    ResponseEntity<Void> res = controller.onStableStudy(SECRET, seriesEvent);

    assertThat(res.getStatusCode()).isEqualTo(HttpStatus.OK);
    verify(ingestionService, never()).ingestAsync(anyString());
  }

  @Test
  void refusesToStartWithWeakSecret() {
    assertThatThrownBy(() -> new OrthancWebhookController(ingestionService, "short"))
        .isInstanceOf(IllegalStateException.class);
    assertThatThrownBy(() -> new OrthancWebhookController(ingestionService, null))
        .isInstanceOf(IllegalStateException.class);
  }
}
