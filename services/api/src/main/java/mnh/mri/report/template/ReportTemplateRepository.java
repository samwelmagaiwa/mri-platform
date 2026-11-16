package mnh.mri.report.template;

import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface ReportTemplateRepository extends JpaRepository<ReportTemplate, UUID> {
  List<ReportTemplate> findByModalityOrModalityIsNullOrderByNameAsc(String modality);
  List<ReportTemplate> findAllByOrderByNameAsc();
}
