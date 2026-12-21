package mnh.mri.report.template;

import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface ReportPhraseRepository extends JpaRepository<ReportPhrase, UUID> {
  List<ReportPhrase> findAllByOrderByShortcutAsc();

  List<ReportPhrase> findByModalityOrModalityIsNullOrderByShortcutAsc(String modality);

  boolean existsByShortcutAndModality(String shortcut, String modality);

  boolean existsByShortcutAndModalityIsNull(String shortcut);
}
