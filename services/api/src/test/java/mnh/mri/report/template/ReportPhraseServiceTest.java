package mnh.mri.report.template;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.Optional;
import java.util.UUID;
import mnh.mri.audit.AuditService;
import mnh.mri.auth.repository.UserRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

class ReportPhraseServiceTest {

  private ReportPhraseRepository repo;
  private ReportPhraseService service;
  private final UUID me = UUID.randomUUID();

  @BeforeEach
  void setUp() {
    repo = mock(ReportPhraseRepository.class);
    service = new ReportPhraseService(repo, mock(UserRepository.class), mock(AuditService.class));
    when(repo.saveAndFlush(any(ReportPhrase.class))).thenAnswer(i -> {
      ReportPhrase p = i.getArgument(0);
      if (p.getId() == null) p.setId(UUID.randomUUID()); // the database assigns it
      return p;
    });
  }

  private static void assertRejected(Runnable call, HttpStatus status) {
    assertThatThrownBy(call::run).isInstanceOfSatisfying(ResponseStatusException.class,
        e -> assertThat(e.getStatusCode()).isEqualTo(status));
  }

  @Test
  void createsAPhraseWithNormalisedModality() {
    ReportPhraseDto dto = service.create(new ReportPhraseSaveRequest("nofx", "No fracture.", "xr", " Bones "), me);
    assertThat(dto.modality()).isEqualTo("XR");
    assertThat(dto.region()).isEqualTo("Bones");
    assertThat(dto.shortcut()).isEqualTo("nofx");
  }

  @Test
  void aDuplicateShortcutForTheSameModalityIsAConflict() {
    when(repo.existsByShortcutAndModality("nofx", "XR")).thenReturn(true);
    assertRejected(() -> service.create(new ReportPhraseSaveRequest("nofx", "t", "XR", null), me), HttpStatus.CONFLICT);
    when(repo.existsByShortcutAndModalityIsNull("fu")).thenReturn(true);
    assertRejected(() -> service.create(new ReportPhraseSaveRequest("fu", "t", null, null), me), HttpStatus.CONFLICT);
    verify(repo, never()).saveAndFlush(any());
  }

  @Test
  void aRaceLostToTheUniqueIndexIsAlsoAConflict() {
    when(repo.saveAndFlush(any(ReportPhrase.class))).thenThrow(new DataIntegrityViolationException("dup"));
    assertRejected(() -> service.create(new ReportPhraseSaveRequest("fu", "t", null, null), me), HttpStatus.CONFLICT);
  }

  @Test
  void rejectsBadModalityBlankTextAndHiddenCharacters() {
    assertRejected(() -> service.create(new ReportPhraseSaveRequest("fu", "t", "ZZ", null), me), HttpStatus.BAD_REQUEST);
    assertRejected(() -> service.create(new ReportPhraseSaveRequest("fu", "   ", null, null), me), HttpStatus.BAD_REQUEST);
    assertRejected(() -> service.create(new ReportPhraseSaveRequest("fu", "a\u202Eb", null, null), me), HttpStatus.BAD_REQUEST);
    assertRejected(() -> service.list("bad"), HttpStatus.BAD_REQUEST);
  }

  @Test
  void updateWithoutChangingTheShortcutSkipsTheUniquenessPrecheck() {
    UUID id = UUID.randomUUID();
    ReportPhrase p = new ReportPhrase();
    p.setShortcut("fu");
    when(repo.findById(id)).thenReturn(Optional.of(p));
    service.update(id, new ReportPhraseSaveRequest("fu", "new text", null, null), me);
    assertThat(p.getText()).isEqualTo("new text");
    verify(repo, never()).existsByShortcutAndModalityIsNull(any());
  }

  @Test
  void missingPhrasesAreNotFound() {
    UUID id = UUID.randomUUID();
    when(repo.findById(id)).thenReturn(Optional.empty());
    assertRejected(() -> service.update(id, new ReportPhraseSaveRequest("fu", "t", null, null), me), HttpStatus.NOT_FOUND);
    assertRejected(() -> service.delete(id, me), HttpStatus.NOT_FOUND);
  }
}
