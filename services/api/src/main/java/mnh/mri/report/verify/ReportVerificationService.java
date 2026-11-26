package mnh.mri.report.verify;

import java.time.Instant;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import java.util.stream.Collectors;
import mnh.mri.audit.AuditService;
import mnh.mri.report.entity.Addendum;
import mnh.mri.report.entity.Report;
import mnh.mri.report.entity.ReportStatus;
import mnh.mri.report.repository.AddendumRepository;
import mnh.mri.report.repository.ReportRepository;
import mnh.mri.settings.SettingKey;
import mnh.mri.settings.SystemSettings;
import mnh.mri.study.entity.Study;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Public authenticity check behind the QR code on printed reports. */
@Service
public class ReportVerificationService {

  private final ReportRepository reportRepo;
  private final AddendumRepository addendumRepo;
  private final AuditService auditService;
  /** Institution name shown on verification (System Settings, read live). */
  private final SystemSettings settings;

  public ReportVerificationService(
      ReportRepository reportRepo,
      AddendumRepository addendumRepo,
      AuditService auditService,
      SystemSettings settings) {
    this.reportRepo = reportRepo;
    this.addendumRepo = addendumRepo;
    this.auditService = auditService;
    this.settings = settings;
  }

  @Transactional(readOnly = true)
  public ReportVerificationDto verify(UUID reportId, String code, String ip, String userAgent) {
    Report report = reportRepo.findById(reportId).orElse(null);
    ReportVerificationDto result;
    if (report == null) {
      result = ReportVerificationDto.of(ReportVerificationDto.Status.NOT_FOUND);
    } else if (report.getStatus() != ReportStatus.SIGNED) {
      result = ReportVerificationDto.of(ReportVerificationDto.Status.NOT_SIGNED);
    } else if (!ReportFingerprint.matches(ReportFingerprint.of(report), code)) {
      result = ReportVerificationDto.of(ReportVerificationDto.Status.CODE_MISMATCH);
    } else {
      result = details(report);
    }
    auditService.log("REPORT_VERIFIED",
        result.status() == ReportVerificationDto.Status.VALID ? "SUCCESS" : "FAILURE",
        null, "report", reportId.toString(), ip, userAgent);
    return result;
  }

  private ReportVerificationDto details(Report report) {
    Study study = report.getStudy();
    List<Addendum> addenda = addendumRepo.findByReportIdOrderByCreatedAtAsc(report.getId());
    Instant lastAddendum = addenda.isEmpty() ? null : addenda.get(addenda.size() - 1).getCreatedAt();
    return new ReportVerificationDto(
        ReportVerificationDto.Status.VALID,
        settings.text(SettingKey.HOSPITAL_NAME),
        initials(study.getPatientName()),
        study.getModality(),
        study.getDescription(),
        study.getStudyDate(),
        report.getAuthor().getUsername(),
        report.getSignedAt(),
        addenda.size(),
        lastAddendum);
  }

  /** DICOM person name "DOE^JOHN^M" → "J.D." (given names first, family name last). */
  static String initials(String dicomName) {
    if (dicomName == null || dicomName.isBlank()) {
      return null;
    }
    String[] parts = dicomName.split("\\^", -1);
    String family = parts[0].trim();
    String given = parts.length > 1 ? parts[1].trim() : "";
    String letters = Arrays.stream((given + " " + family).trim().split("[\\s,]+"))
        .filter(s -> !s.isEmpty())
        .map(s -> s.substring(0, 1).toUpperCase() + ".")
        .collect(Collectors.joining());
    return letters.isEmpty() ? null : letters;
  }
}
