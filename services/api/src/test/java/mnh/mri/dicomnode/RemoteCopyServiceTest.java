package mnh.mri.dicomnode;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.time.Duration;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import mnh.mri.audit.AuditService;
import mnh.mri.dicomnode.dto.RetrieveJobDto;
import mnh.mri.study.repository.StudyRepository;
import mnh.mri.webhook.OrthancClient;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.InOrder;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.ResourceAccessException;

class RemoteCopyServiceTest {

  private static final String STUDY = "1.2.3";

  private final RemoteCopyStore copies = mock(RemoteCopyStore.class);
  private final StreamRetrievalService streams = mock(StreamRetrievalService.class);
  private final OrthancClient orthanc = mock(OrthancClient.class);
  private final StudyRepository studies = mock(StudyRepository.class);
  private final AuditService audit = mock(AuditService.class);
  private final UUID user = UUID.randomUUID();
  private final StreamRetrievalService.Source source = new StreamRetrievalService.Source("CLV", "10.0.0.5", 1000, "AE");
  private final RemoteCopyService service =
      new RemoteCopyService(copies, streams, orthanc, studies, audit, Duration.ofHours(24));

  @BeforeEach
  void aStudyOnTheWorklist() {
    when(studies.findByStudyInstanceUidInAndDeletedAtIsNull(Set.of(STUDY)))
        .thenReturn(List.of(mock(StudyRepository.StudyRef.class)));
    when(streams.source("CLV")).thenReturn(Optional.of(source));
    when(streams.start(source, STUDY, user)).thenReturn(job("Pending", null));
  }

  private static RetrieveJobDto job(String state, String error) {
    return new RetrieveJobDto("stream-1", state, 0, error, true);
  }

  private void copy(boolean complete) {
    when(copies.find(STUDY)).thenReturn(Optional.of(new RemoteCopyStore.Copy("CLV", complete)));
  }

  private void fetchEndsAs(String state, String error) {
    when(streams.await(eq("stream-1"), any())).thenReturn(job(state, error));
  }

  @Test
  void aStudyOfOurOwnIsLeftAsItIs() {
    service.ensure(STUDY, user);

    verifyNoInteractions(streams);
  }

  @Test
  void aCopyThatIsHereIsNotedAsInUseBeforeItIsLookedAt() {
    copy(true);

    service.ensure(STUDY, user);

    InOrder order = inOrder(copies);
    order.verify(copies).opened(eq(STUDY), any(), any());
    order.verify(copies).find(STUDY);
    verifyNoInteractions(streams);
  }

  @Test
  void imagesThatWereRemovedAreFetchedAndWaitedFor() {
    copy(false);
    fetchEndsAs("Success", null);

    service.ensure(STUDY, user);

    verify(streams).start(source, STUDY, user);
  }

  @Test
  void aFailedOrSlowFetchIsSaidSo() {
    copy(false);
    fetchEndsAs("Failure", "nothing was kept");
    assertThatThrownBy(() -> service.ensure(STUDY, user)).hasMessageContaining("502").hasMessageContaining("nothing");

    fetchEndsAs("Running", null);
    assertThatThrownBy(() -> service.ensure(STUDY, user)).hasMessageContaining("503").hasMessageContaining("CLV");
  }

  @Test
  void aStudyDeletedFromThePlatformIsNotBroughtBack() {
    copy(false);
    when(studies.findByStudyInstanceUidInAndDeletedAtIsNull(Set.of(STUDY))).thenReturn(List.of());

    service.ensure(STUDY, user);

    verify(streams, never()).start(any(), anyString(), any());
  }

  @Test
  void onlyTheImagesThatWereBroughtAreRemoved() {
    runRemovals();
    when(copies.release(eq(STUDY), any())).thenReturn(true);
    when(copies.images(STUDY)).thenReturn(List.of("a", "gone", "stuck"));
    doThrow(HttpClientErrorException.create(HttpStatus.NOT_FOUND, "Not Found", new HttpHeaders(), null, null))
        .when(orthanc).deleteInstance("gone");
    doThrow(new ResourceAccessException("down")).when(orthanc).deleteInstance("stuck");

    service.removeUnused();

    verify(copies).removeImage(STUDY, "a");
    verify(copies).removeImage(STUDY, "gone");
    verify(copies, never()).removeImage(STUDY, "stuck");
    verify(orthanc, never()).deleteStudy(anyString());
    verify(audit).log("REMOTE_COPY_REMOVED", "FAILURE", null, "study_uid", STUDY, null, null);
  }

  @Test
  void aStudyOpenedJustNowIsNotRemoved() {
    runRemovals();
    when(copies.release(eq(STUDY), any())).thenReturn(false);

    service.removeUnused();

    verifyNoInteractions(orthanc, audit);
  }

  private void runRemovals() {
    when(copies.unusedSince(any())).thenReturn(List.of(STUDY));
    doAnswer(call -> {
      call.<Runnable>getArgument(1).run();
      return null;
    }).when(streams).unlessFetching(eq(STUDY), any());
  }
}
