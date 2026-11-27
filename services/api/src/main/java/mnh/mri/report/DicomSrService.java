package mnh.mri.report;

import java.time.ZoneOffset;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import mnh.mri.report.entity.Addendum;
import mnh.mri.report.entity.Report;
import mnh.mri.webhook.OrthancClient;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

/**
 * Generates a DICOM Basic Text SR (SOP class 1.2.840.10008.5.1.4.1.1.88.11) for a signed
 * radiology report and stores it in Orthanc under the same study, using Orthanc's
 * /tools/create-dicom REST endpoint.
 */
@Service
public class DicomSrService {

  private static final Logger log = LoggerFactory.getLogger(DicomSrService.class);

  /** Basic Text SR SOP class UID */
  private static final String SR_SOP_CLASS = "1.2.840.10008.5.1.4.1.1.88.11";

  private static final DateTimeFormatter DATE_FMT = DateTimeFormatter.ofPattern("yyyyMMdd");
  private static final DateTimeFormatter TIME_FMT = DateTimeFormatter.ofPattern("HHmmss");

  private final OrthancClient orthanc;

  public DicomSrService(OrthancClient orthanc) {
    this.orthanc = orthanc;
  }

  /**
   * Creates a DICOM SR in Orthanc for the signed report and returns the new Orthanc instance ID.
   * Logs a warning and returns {@code null} on failure — sign succeeds regardless.
   */
  public String createForReport(Report report, List<Addendum> addenda) {
    try {
      Map<String, Object> body = buildCreateDicomBody(report, addenda);
      String instanceId = orthanc.createDicomInstance(body);
      log.info("DICOM SR created: instance={} study={}", instanceId, report.getStudy().getOrthancId());
      return instanceId;
    } catch (Exception e) {
      log.warn("DICOM SR creation failed for report {} (non-fatal): {}", report.getId(), e.getMessage());
      return null;
    }
  }

  private Map<String, Object> buildCreateDicomBody(Report report, List<Addendum> addenda) {
    ZonedDateTime now = ZonedDateTime.now(ZoneOffset.UTC);
    String contentDate = DATE_FMT.format(now);
    String contentTime = TIME_FMT.format(now);

    var study = report.getStudy();
    String studyDateStr = study.getStudyDate() != null
        ? study.getStudyDate().format(DATE_FMT) : contentDate;

    Map<String, Object> tags = new LinkedHashMap<>();
    tags.put("SOPClassUID",        SR_SOP_CLASS);
    tags.put("Modality",           "SR");
    tags.put("SeriesDescription",  "Radiology Report");
    tags.put("SeriesNumber",       "1000");
    tags.put("InstanceNumber",     "1");
    tags.put("ContentDate",        contentDate);
    tags.put("ContentTime",        contentTime);
    tags.put("StudyDate",          studyDateStr);
    tags.put("StudyTime",          "000000");
    tags.put("CompletionFlag",     "COMPLETE");
    tags.put("VerificationFlag",   "VERIFIED");

    if (study.getAccessionNumber() != null) tags.put("AccessionNumber", study.getAccessionNumber());
    if (study.getPatientName()     != null) tags.put("PatientName",     study.getPatientName());
    if (study.getPatientId()       != null) tags.put("PatientID",       study.getPatientId());
    if (study.getStudyInstanceUid()!= null) tags.put("StudyInstanceUID", study.getStudyInstanceUid());

    tags.put("ConceptNameCodeSequence", List.of(Map.of(
        "CodeValue",             "11528-7",
        "CodingSchemeDesignator","LN",
        "CodeMeaning",           "Radiology Report")));

    tags.put("ContentSequence", buildContentSequence(report, addenda));

    Map<String, Object> body = new LinkedHashMap<>();
    body.put("Tags",   tags);
    body.put("Parent", study.getOrthancId());
    return body;
  }

  private List<Map<String, Object>> buildContentSequence(Report report, List<Addendum> addenda) {
    List<Map<String, Object>> items = new ArrayList<>();

    if (report.getContent() != null && !report.getContent().isBlank()) {
      items.add(textItem("121070", "DCM", "Findings", report.getContent()));
    }

    if (report.getImpression() != null && !report.getImpression().isBlank()) {
      items.add(textItem("121076", "DCM", "Conclusions", report.getImpression()));
    }

    for (Addendum a : addenda) {
      if (a.getContent() != null && !a.getContent().isBlank()) {
        items.add(textItem("121110", "DCM", "Addendum", a.getContent()));
      }
    }

    return items;
  }

  private static Map<String, Object> textItem(
      String codeValue, String scheme, String meaning, String text) {
    return Map.of(
        "RelationshipType",        "CONTAINS",
        "ValueType",               "TEXT",
        "ConceptNameCodeSequence", List.of(Map.of(
            "CodeValue",             codeValue,
            "CodingSchemeDesignator", scheme,
            "CodeMeaning",            meaning)),
        "TextValue",               text);
  }
}
