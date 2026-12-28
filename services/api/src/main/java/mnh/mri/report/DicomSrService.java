package mnh.mri.report;

import java.math.BigInteger;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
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
 * Writes a signed radiology report and its addenda into Orthanc as a DICOM Basic Text SR (SOP class
 * 1.2.840.10008.5.1.4.1.1.88.11) under the same study, using Orthanc's /tools/create-dicom REST endpoint.
 *
 * <p>Each version of a report (as signed, then with each addendum) is a document of its own that holds the whole
 * report and names the version it supersedes in the Predecessor Documents Sequence (PS3.3 C.17.2). A version's UIDs
 * follow from the report and its number of addenda, so writing it again gives the same instance, which the PACS keeps
 * only once.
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

  private static final String SERIES_DESCRIPTION = "Radiology Report";

  private static final String SERIES_NUMBER = "1000";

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

  private static final DateTimeFormatter DATE_FMT =
      DateTimeFormatter.ofPattern("yyyyMMdd").withZone(ZoneOffset.UTC);
  private static final DateTimeFormatter TIME_FMT =
      DateTimeFormatter.ofPattern("HHmmss").withZone(ZoneOffset.UTC);
  private static final DateTimeFormatter UTC_DATE_TIME_FMT =
      DateTimeFormatter.ofPattern("yyyyMMddHHmmssxx").withZone(ZoneOffset.UTC);

  private static final Pattern LINE_BREAK = Pattern.compile("\r\n|\r|\n");

  /** A report SR, by its DICOM identity. */
  public record SrRef(String seriesInstanceUid, String sopInstanceUid) {}

  /**
   * The report SRs a study already holds.
   *
   * @param current one that says what the report says now, under the names it was attested by
   * @param others every other one
   */
  public record Copies(Optional<SrRef> current, List<SrRef> others) {}

  private final OrthancClient orthanc;
  private final SystemSettings settings;

  public DicomSrService(OrthancClient orthanc, SystemSettings settings) {
    this.orthanc = orthanc;
    this.settings = settings;
  }

  /**
   * Writes the SR of the signed report as it stands, addenda included.
   *
   * @param addenda the report's addenda, oldest first
   * @param signer user name of whoever signed the report
   * @param predecessors the SRs this one supersedes
   * @throws ReportSrException if the study's images cannot identify the study, or the SR was filed under another one
   * @throws org.springframework.web.client.RestClientException if the PACS cannot be reached or refuses the request
   * @throws java.util.NoSuchElementException if the study holds no images
   */
  public SrRef store(Report report, List<Addendum> addenda, String signer, List<SrRef> predecessors) {
    String studyId = report.getStudy().getOrthancId();
    SrRef ref = new SrRef(
        uid("report-sr-series:" + report.getId()),
        uid("report-sr-instance:" + report.getId() + ":" + addenda.size()));
    // A document never names itself, as it would when a copy of this very version differs only in who attested it.
    List<SrRef> superseded = predecessors.stream()
        .filter(predecessor -> !predecessor.sopInstanceUid().equals(ref.sopInstanceUid()))
        .toList();
    CreatedInstance sr = orthanc.createDicomInstance(
        buildCreateDicomBody(report, addenda, signer, superseded, ref, orthanc.sampleInstanceTags(studyId)));
    if (!studyId.equals(sr.studyId())) {
      // "Force" also lifts Orthanc's consistency checks: never leave a report filed under another study.
      log.error("DICOM SR {} of report {} was filed under study {} instead of {}; removing it",
          sr.id(), report.getId(), sr.studyId(), studyId);
      orthanc.deleteInstance(sr.id());
      throw new ReportSrException("The PACS filed the report under another study");
    }
    log.info("DICOM SR stored: instance={} study={}", sr.id(), studyId);
    return ref;
  }

  /**
   * Looks for SRs of the report that the study already holds, so a copy that was never recorded is not written twice.
   * Takes the same arguments as {@link #store}, and throws rather than answer "none" when the PACS cannot be read.
   */
  public Copies findCopies(Report report, List<Addendum> addenda, String signer) {
    Optional<SrRef> current = Optional.empty();
    List<SrRef> others = new ArrayList<>();
    for (Map<String, Object> series : orthanc.studySeries(report.getStudy().getOrthancId())) {
      if (!isReportSeries(series)) {
        continue;
      }
      for (Object instanceId : (List<?>) series.get("Instances")) {
        Map<String, Object> tags = orthanc.instanceTags((String) instanceId);
        SrRef ref = new SrRef((String) tags.get("SeriesInstanceUID"), (String) tags.get("SOPInstanceUID"));
        if (current.isEmpty() && saysTheSame(tags, report, addenda, signer)) {
          current = Optional.of(ref);
        } else {
          others.add(ref);
        }
      }
    }
    return new Copies(current, others);
  }

  private static boolean isReportSeries(Map<String, Object> series) {
    return series.get("MainDicomTags") instanceof Map<?, ?> tags
        && "SR".equals(tags.get("Modality"))
        && SERIES_DESCRIPTION.equals(tags.get("SeriesDescription"))
        && SERIES_NUMBER.equals(tags.get("SeriesNumber"));
  }

  private boolean saysTheSame(Map<String, Object> tags, Report report, List<Addendum> addenda, String signer) {
    return statements(tags.get("ContentSequence")).equals(statements(buildContentSequence(report, addenda)))
        && attestations(tags.get("VerifyingObserverSequence"))
            .equals(attestations(verifyingObservers(report, addenda, signer)));
  }

  /** Each content item as its concept and text. */
  private static List<List<String>> statements(Object contentSequence) {
    return items(contentSequence).stream()
        .map(item -> List.of(
            items(item.get("ConceptNameCodeSequence")).stream()
                .map(concept -> text(concept.get("CodeValue")))
                .collect(Collectors.joining()),
            text(item.get("TextValue"))))
        .toList();
  }

  /** Each verifying observer as name and time. */
  private static List<List<String>> attestations(Object observerSequence) {
    return items(observerSequence).stream()
        .map(item -> List.of(text(item.get("VerifyingObserverName")), text(item.get("VerificationDateTime"))))
        .toList();
  }

  private static List<Map<?, ?>> items(Object sequence) {
    List<Map<?, ?>> items = new ArrayList<>();
    if (sequence instanceof List<?> list) {
      list.forEach(item -> items.add((Map<?, ?>) item));
    }
    return items;
  }

  /** Trailing spaces are padding, not part of a DICOM value. */
  private static String text(Object value) {
    return value instanceof String s ? s.stripTrailing() : "";
  }

  private Map<String, Object> buildCreateDicomBody(
      Report report,
      List<Addendum> addenda,
      String signer,
      List<SrRef> predecessors,
      SrRef ref,
      Map<String, Object> studyImage) {
    // This version of the content exists since its latest attestation.
    Instant attested = addenda.isEmpty() ? report.getSignedAt() : addenda.get(addenda.size() - 1).getCreatedAt();

    Map<String, Object> tags = patientAndStudyTags(studyImage);
    tags.put("SpecificCharacterSet", UTF_8_CHARACTER_SET);
    tags.put("SOPClassUID",        SR_SOP_CLASS);
    tags.put("SOPInstanceUID",     ref.sopInstanceUid());
    // General Equipment and SR Document Series
    tags.put("Manufacturer",       "");
    tags.put("Modality",           "SR");
    tags.put("SeriesInstanceUID",  ref.seriesInstanceUid());
    tags.put("SeriesDescription",  SERIES_DESCRIPTION);
    tags.put("SeriesNumber",       SERIES_NUMBER);
    tags.put("ReferencedPerformedProcedureStepSequence", List.of());
    // SR Document General
    tags.put("InstanceNumber",     String.valueOf(addenda.size() + 1));
    tags.put("ContentDate",        DATE_FMT.format(attested));
    tags.put("ContentTime",        TIME_FMT.format(attested));
    tags.put("PreliminaryFlag",    "FINAL");
    tags.put("CompletionFlag",     "COMPLETE");
    tags.put("VerificationFlag",   "VERIFIED");
    tags.put("VerifyingObserverSequence", verifyingObservers(report, addenda, signer));
    tags.put("PerformedProcedureCodeSequence", List.of());
    if (!predecessors.isEmpty()) {
      tags.put("PredecessorDocumentsSequence", predecessorDocuments(
          (String) tags.get("StudyInstanceUID"), predecessors, !addenda.isEmpty()));
    }
    // SR Document Content: the root container and what it contains
    tags.put("ValueType",          "CONTAINER");
    tags.put("ConceptNameCodeSequence", List.of(code("11528-7", "LN", "Radiology Report")));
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
      throw new ReportSrException("The study's images have no StudyInstanceUID");
    }
    return tags;
  }

  /** The signature, then each addendum: whoever wrote it is accountable for it, from the time they added it. */
  private List<Map<String, Object>> verifyingObservers(Report report, List<Addendum> addenda, String signer) {
    List<Map<String, Object>> observers = new ArrayList<>();
    observers.add(verifyingObserver(signer, report.getSignedAt()));
    for (Addendum a : addenda) {
      observers.add(verifyingObserver(a.getAuthor().getUsername(), a.getCreatedAt()));
    }
    return observers;
  }

  private Map<String, Object> verifyingObserver(String name, Instant at) {
    return Map.of(
        "VerifyingObserverName",                       nameValue(name),
        "VerifyingObserverIdentificationCodeSequence", List.of(),
        "VerifyingOrganization",                       nameValue(settings.text(SettingKey.HOSPITAL_NAME)),
        "VerificationDateTime",                        UTC_DATE_TIME_FMT.format(at));
  }

  /** The superseded SRs (PS3.3 table C.17-3), each with its purpose from CID 7009. */
  private static List<Map<String, Object>> predecessorDocuments(
      String studyInstanceUid, List<SrRef> predecessors, boolean addended) {
    Map<String, String> purpose = addended
        ? code("121361", "DCM", "Addended report")
        : code("121360", "DCM", "Replaced report");
    Map<String, List<SrRef>> bySeries = predecessors.stream()
        .collect(Collectors.groupingBy(SrRef::seriesInstanceUid, LinkedHashMap::new, Collectors.toList()));
    return List.of(Map.of(
        "StudyInstanceUID", studyInstanceUid,
        "ReferencedSeriesSequence", bySeries.entrySet().stream()
            .map(series -> Map.of(
                "SeriesInstanceUID", series.getKey(),
                "ReferencedSOPSequence", series.getValue().stream()
                    .map(ref -> Map.of(
                        "ReferencedSOPClassUID", SR_SOP_CLASS,
                        "ReferencedSOPInstanceUID", ref.sopInstanceUid(),
                        "PurposeOfReferenceCodeSequence", List.of(purpose)))
                    .toList()))
            .toList()));
  }

  private static Map<String, String> code(String value, String scheme, String meaning) {
    return Map.of("CodeValue", value, "CodingSchemeDesignator", scheme, "CodeMeaning", meaning);
  }

  /** A UID under the UUID root (PS3.5 B.2), the same for the same name. */
  private static String uid(String name) {
    UUID uuid = UUID.nameUUIDFromBytes(name.getBytes(StandardCharsets.UTF_8));
    byte[] bytes = ByteBuffer.allocate(16)
        .putLong(uuid.getMostSignificantBits())
        .putLong(uuid.getLeastSignificantBits())
        .array();
    return "2.25." + new BigInteger(1, bytes);
  }

  /** At most 64 characters, without those DICOM reads as separators in a name. */
  private static String nameValue(String text) {
    String value = text.replaceAll("[\\\\^=\\p{Cntrl}]", " ");
    return value.substring(0, value.offsetByCodePoints(0, Math.min(64, value.codePointCount(0, value.length()))));
  }

  private static List<Map<String, Object>> buildContentSequence(Report report, List<Addendum> addenda) {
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
        "ConceptNameCodeSequence", List.of(code(codeValue, scheme, meaning)),
        // A line break in an SR text value is CR LF (PS3.3 C.17.3.3); everything else stays as signed.
        "TextValue",               LINE_BREAK.matcher(text).replaceAll("\r\n"));
  }
}
