package mnh.mri.report;

import java.time.ZoneOffset;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;
import mnh.mri.report.entity.Addendum;
import mnh.mri.report.entity.Report;
import mnh.mri.settings.SettingKey;
import mnh.mri.settings.SystemSettings;
import mnh.mri.webhook.OrthancClient;
import mnh.mri.webhook.OrthancClient.CreatedInstance;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

/**
 * Generates a DICOM Basic Text SR (SOP class 1.2.840.10008.5.1.4.1.1.88.11) for a signed
 * radiology report and stores it in Orthanc under the same study, using Orthanc's
 * /tools/create-dicom REST endpoint.
 *
 * <p>The request names no {@code Parent}: with one, Orthanc encodes the SR in the study's character set (Latin-1 for
 * most scanners) and silently drops every character outside it. The SR is UTF-8 instead, and takes its patient and
 * study values from one of the study's images.
 */
@Service
public class DicomSrService {

  private static final Logger log = LoggerFactory.getLogger(DicomSrService.class);

  /** Basic Text SR SOP class UID */
  private static final String SR_SOP_CLASS = "1.2.840.10008.5.1.4.1.1.88.11";

  private static final String UTF_8_CHARACTER_SET = "ISO_IR 192";

  /**
   * Patient and General Study attributes the SR must have, empty when the study has no value. Orthanc makes up a
   * patient ID, study date and study time for a new instance that does not state them.
   */
  private static final List<String> REQUIRED_STUDY_ATTRIBUTES = List.of(
      "PatientName", "PatientID", "PatientBirthDate", "PatientSex", "StudyInstanceUID", "StudyDate", "StudyTime",
      "ReferringPhysicianName", "StudyID", "AccessionNumber");

  /** Further patient and study attributes, copied when the study has them. */
  private static final List<String> OPTIONAL_STUDY_ATTRIBUTES = List.of(
      "IssuerOfPatientID", "TypeOfPatientID", "PatientBirthTime", "OtherPatientIDs", "OtherPatientNames",
      "EthnicGroup", "PatientComments", "PatientIdentityRemoved", "DeidentificationMethod", "StudyDescription",
      "PhysiciansOfRecord", "NameOfPhysiciansReadingStudy");

  private static final DateTimeFormatter DATE_FMT = DateTimeFormatter.ofPattern("yyyyMMdd");
  private static final DateTimeFormatter TIME_FMT = DateTimeFormatter.ofPattern("HHmmss");
  private static final DateTimeFormatter UTC_DATE_TIME_FMT =
      DateTimeFormatter.ofPattern("yyyyMMddHHmmssxx").withZone(ZoneOffset.UTC);

  private static final Pattern LINE_BREAK = Pattern.compile("\r\n|\r|\n");

  private final OrthancClient orthanc;
  private final SystemSettings settings;

  public DicomSrService(OrthancClient orthanc, SystemSettings settings) {
    this.orthanc = orthanc;
    this.settings = settings;
  }

  /**
   * Creates a DICOM SR in Orthanc for the signed report and returns the new Orthanc instance ID.
   * Logs a warning and returns {@code null} on failure — sign succeeds regardless.
   *
   * @param signer user name of whoever signed the report, recorded as its verifying observer
   */
  public String createForReport(Report report, List<Addendum> addenda, String signer) {
    try {
      String studyId = report.getStudy().getOrthancId();
      CreatedInstance sr = orthanc.createDicomInstance(
          buildCreateDicomBody(report, addenda, signer, orthanc.sampleInstanceTags(studyId)));
      if (!studyId.equals(sr.studyId())) {
        // "Force" also lifts Orthanc's consistency checks: never leave a report filed under another study.
        log.error("DICOM SR {} of report {} was filed under study {} instead of {}; removing it",
            sr.id(), report.getId(), sr.studyId(), studyId);
        orthanc.deleteInstance(sr.id());
        return null;
      }
      log.info("DICOM SR created: instance={} study={}", sr.id(), studyId);
      return sr.id();
    } catch (Exception e) {
      log.warn("DICOM SR creation failed for report {} (non-fatal): {}", report.getId(), e.getMessage());
      return null;
    }
  }

  private Map<String, Object> buildCreateDicomBody(
      Report report, List<Addendum> addenda, String signer, Map<String, Object> studyImage) {
    ZonedDateTime now = ZonedDateTime.now(ZoneOffset.UTC);
    String contentDate = DATE_FMT.format(now);
    String contentTime = TIME_FMT.format(now);

    Map<String, Object> tags = patientAndStudyTags(studyImage);
    tags.put("SpecificCharacterSet", UTF_8_CHARACTER_SET);
    tags.put("SOPClassUID",        SR_SOP_CLASS);
    // General Equipment and SR Document Series
    tags.put("Manufacturer",       "");
    tags.put("Modality",           "SR");
    tags.put("SeriesDescription",  "Radiology Report");
    tags.put("SeriesNumber",       "1000");
    tags.put("ReferencedPerformedProcedureStepSequence", List.of());
    // SR Document General
    tags.put("InstanceNumber",     "1");
    tags.put("ContentDate",        contentDate);
    tags.put("ContentTime",        contentTime);
    tags.put("CompletionFlag",     "COMPLETE");
    tags.put("VerificationFlag",   "VERIFIED");
    tags.put("VerifyingObserverSequence", List.of(verifyingObserver(report, signer)));
    tags.put("PerformedProcedureCodeSequence", List.of());
    // SR Document Content: the root container and what it contains
    tags.put("ValueType",          "CONTAINER");
    tags.put("ConceptNameCodeSequence", List.of(Map.of(
        "CodeValue",             "11528-7",
        "CodingSchemeDesignator","LN",
        "CodeMeaning",           "Radiology Report")));
    tags.put("ContinuityOfContent", "SEPARATE");
    tags.put("ContentSequence", buildContentSequence(report, addenda));

    Map<String, Object> body = new LinkedHashMap<>();
    body.put("Tags",  tags);
    // Orthanc refuses the StudyInstanceUID of the study without it.
    body.put("Force", true);
    // Report text stays text, even when it looks like a data URI.
    body.put("InterpretBinaryTags", false);
    return body;
  }

  private static Map<String, Object> patientAndStudyTags(Map<String, Object> studyImage) {
    Map<String, Object> tags = new LinkedHashMap<>();
    for (String name : REQUIRED_STUDY_ATTRIBUTES) {
      tags.put(name, studyImage.get(name) instanceof String value ? value : "");
    }
    for (String name : OPTIONAL_STUDY_ATTRIBUTES) {
      if (studyImage.get(name) instanceof String value) {
        tags.put(name, value);
      }
    }
    if ("".equals(tags.get("StudyInstanceUID"))) {
      throw new IllegalStateException("The study's images have no StudyInstanceUID");
    }
    return tags;
  }

  private Map<String, Object> verifyingObserver(Report report, String signer) {
    return Map.of(
        "VerifyingObserverName",                       nameValue(signer),
        "VerifyingObserverIdentificationCodeSequence", List.of(),
        "VerifyingOrganization",                       nameValue(settings.text(SettingKey.HOSPITAL_NAME)),
        "VerificationDateTime",                        UTC_DATE_TIME_FMT.format(report.getSignedAt()));
  }

  /** At most 64 characters, without those DICOM reads as separators in a name. */
  private static String nameValue(String text) {
    String value = text.replaceAll("[\\\\^=\\p{Cntrl}]", " ");
    return value.substring(0, value.offsetByCodePoints(0, Math.min(64, value.codePointCount(0, value.length()))));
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
        items.add(textItem("121078", "DCM", "Addendum", a.getContent()));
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
        // A line break in an SR text value is CR LF (PS3.3 C.17.3.3); everything else stays as signed.
        "TextValue",               LINE_BREAK.matcher(text).replaceAll("\r\n"));
  }
}
