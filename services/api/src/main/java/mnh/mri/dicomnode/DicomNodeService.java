package mnh.mri.dicomnode;

import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import mnh.mri.audit.AuditService;
import mnh.mri.dicomnode.dto.DicomNodeDto;
import mnh.mri.dicomnode.dto.EchoResultDto;
import mnh.mri.dicomnode.dto.RemoteStudyDto;
import mnh.mri.dicomnode.dto.RemoteStudyQuery;
import mnh.mri.dicomnode.dto.RetrieveJobDto;
import mnh.mri.dicomnode.dto.RetrieveSourceDto;
import mnh.mri.dicomnode.dto.SaveDicomNodeRequest;
import mnh.mri.dicomnode.dto.SendDestinationDto;
import mnh.mri.study.StudyIngestionService;
import mnh.mri.study.entity.Study;
import mnh.mri.study.repository.StudyRepository;
import mnh.mri.webhook.OrthancClient;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.RestClientException;
import org.springframework.web.server.ResponseStatusException;

/**
 * DICOM nodes: connection details and permissions are stored in Orthanc; the node's role
 * and a free-text manufacturer label are stored in {@code dicom_nodes}. Every change is
 * audited. Also runs study searches and retrievals against remote PACS nodes.
 */
@Service
public class DicomNodeService {

  private static final Logger log = LoggerFactory.getLogger(DicomNodeService.class);

  private final OrthancClient orthanc;
  private final DicomNodeMetadataRepository metadataRepo;
  private final StudyRepository studyRepo;
  private final AuditService audit;
  private final StudyIngestionService ingestion;
  private final StreamRetrievalService streams;

  public DicomNodeService(OrthancClient orthanc, DicomNodeMetadataRepository metadataRepo,
      StudyRepository studyRepo, AuditService audit, StudyIngestionService ingestion, StreamRetrievalService streams) {
    this.orthanc = orthanc;
    this.metadataRepo = metadataRepo;
    this.studyRepo = studyRepo;
    this.audit = audit;
    this.ingestion = ingestion;
    this.streams = streams;
  }

  public List<DicomNodeDto> listAll() {
    return orthanc.listModalities().stream()
        .map(name -> toDto(name, orthanc.getModality(name)))
        .toList();
  }

  /** Nodes studies can be retrieved from: what a non-administrator needs to pick one, nothing more. */
  public List<RetrieveSourceDto> listRetrieveSources() {
    return orthanc.listModalities().stream()
        .map(name -> metadataRepo.findById(name).orElse(null))
        .filter(m -> m != null && isRemote(m.getNodeType()))
        .map(m -> new RetrieveSourceDto(m.getName(), m.getLocation(), m.isAutoSearch()))
        .toList();
  }

  /** Nodes a study can be sent to, without their network details. */
  public List<SendDestinationDto> listSendDestinations() {
    List<SendDestinationDto> out = new ArrayList<>();
    for (String name : orthanc.listModalities()) {
      DicomNodeMetadata meta = metadataRepo.findById(name).orElse(null);
      if (canReceive(meta)) {
        out.add(new SendDestinationDto(name, meta == null ? null : meta.getLocation()));
      }
    }
    return out;
  }

  /**
   * Refuses a send target that is not a registered node able to receive images. The name ends up in a PACS URL, so
   * only names the PACS itself lists get through.
   */
  public void requireSendDestination(String name) {
    if (!orthanc.listModalities().contains(name)) {
      throw new ResponseStatusException(HttpStatus.NOT_FOUND, "DICOM node not found");
    }
    if (!canReceive(metadataRepo.findById(name).orElse(null))) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Studies cannot be sent to a printer");
    }
  }

  public DicomNodeDto get(String name) {
    Map<String, Object> cfg = orthanc.getModality(name);
    return cfg.isEmpty() ? null : toDto(name, cfg);
  }

  /**
   * Creates or updates a node. When {@code previousName} differs from the new name, the
   * new entry is written first and only then is the old one removed, so a failed save
   * never loses the node.
   */
  public DicomNodeDto save(String previousName, SaveDicomNodeRequest req, UUID adminId) {
    DicomNodePermissions perms = req.nodeType().defaults().with(
        req.allowStore(), req.allowWorklist(), req.allowFind(), req.allowMove(), req.allowGet(),
        req.allowStorageCommitment());
    try {
      orthanc.putModality(req.name(), req.aet().trim(), req.host().trim(), req.port(),
          orthancManufacturer(req.manufacturer()), perms.toOrthancFlags());
    } catch (RuntimeException e) {
      throw new ResponseStatusException(HttpStatus.BAD_GATEWAY,
          "The PACS rejected the node: " + rootMessage(e));
    }
    DicomNodeMetadata meta = metadataRepo.findById(req.name()).orElseGet(DicomNodeMetadata::new);
    // A request without location/autoSearch (e.g. a client that does not know them) keeps what was
    // stored, also across a rename.
    DicomNodeMetadata stored = previousName == null || previousName.equals(req.name())
        ? meta : metadataRepo.findById(previousName).orElse(meta);
    meta.setLocation(req.location() != null ? blankToNull(req.location()) : stored.getLocation());
    meta.setAutoSearch(req.autoSearch() != null ? req.autoSearch() : stored.isAutoSearch());
    meta.setStreamPort(req.streamPort() == null ? stored.getStreamPort()
        : req.streamPort() == 0 ? null : req.streamPort());
    meta.setName(req.name());
    meta.setNodeType(req.nodeType());
    meta.setManufacturerLabel(blankToNull(req.manufacturer()));
    meta.setUpdatedAt(Instant.now());
    meta.setUpdatedBy(adminId);
    metadataRepo.save(meta);

    if (previousName != null && !previousName.equals(req.name())) {
      delete(previousName, adminId);
    }
    audit.log("DICOM_NODE_SAVED", "SUCCESS", adminId, "dicom_node", req.name(), null, null);
    log.info("DICOM node {} saved: aet={} host={}:{} type={} permissions={}", req.name(),
        req.aet(), req.host(), req.port(), req.nodeType(), perms);
    return new DicomNodeDto(req.name(), req.aet().trim(), req.host().trim(), req.port(),
        blankToNull(req.manufacturer()), req.nodeType().name(), perms,
        meta.getLocation(), meta.isAutoSearch(), meta.getStreamPort());
  }

  public void delete(String name, UUID adminId) {
    orthanc.deleteModality(name);
    metadataRepo.deleteById(name);
    audit.log("DICOM_NODE_DELETED", "SUCCESS", adminId, "dicom_node", name, null, null);
  }

  public EchoResultDto echo(String name) {
    long latency = orthanc.echoModality(name);
    if (latency >= 0) {
      return new EchoResultDto(name, true, latency,
          "C-ECHO succeeded — node is reachable (" + latency + " ms)");
    }
    return new EchoResultDto(name, false, -1,
        "C-ECHO failed — check AE title, IP address, port, and that the remote device is powered on");
  }

  // ── Remote PACS: query / retrieve ────────────────────────────────────────

  /** Study-level C-FIND on a remote PACS or workstation. Audited (it searches patient data). */
  public List<RemoteStudyDto> queryRemote(String name, RemoteStudyQuery q, UUID userId) {
    requireRemoteNode(name);
    if (q.isEmpty()) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
          "Give at least one search criterion (patient ID or name, accession number, date or modality)");
    }
    Map<String, String> query = new LinkedHashMap<>();
    query.put("PatientID", nz(q.patientId()));
    query.put("PatientName", nz(q.patientName()));
    query.put("AccessionNumber", nz(q.accessionNumber()));
    query.put("StudyDate", nz(q.studyDate()));
    query.put("ModalitiesInStudy", nz(q.modality()));
    // Empty values ask the remote node to return the attribute; one that cannot simply leaves it out.
    for (String wanted : List.of("StudyInstanceUID", "StudyDescription", "StudyTime", "PatientSex", "PatientBirthDate",
        "NumberOfStudyRelatedSeries", "NumberOfStudyRelatedInstances")) {
      query.put(wanted, "");
    }

    List<Map<String, Object>> answers;
    try {
      answers = orthanc.queryStudies(name, query);
    } catch (HttpClientErrorException e) {
      throw new ResponseStatusException(HttpStatus.BAD_GATEWAY,
          "The remote PACS refused the search — check that it accepts queries from our AE title");
    } catch (RestClientException e) {
      throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "The remote PACS did not answer: " + e.getMessage());
    }
    audit.log("DICOM_REMOTE_QUERY", "SUCCESS", userId, "dicom_node", name, null, null);

    Set<String> uids = answers.stream().map(a -> str(a.get("StudyInstanceUID"))).filter(Objects::nonNull)
        .collect(Collectors.toSet());
    Map<String, StudyRepository.StudyRef> held = uids.isEmpty() ? Map.of()
        : studyRepo.findByStudyInstanceUidInAndDeletedAtIsNull(uids).stream()
            .collect(Collectors.toMap(StudyRepository.StudyRef::getStudyInstanceUid, Function.identity(),
                (first, second) -> first));

    List<RemoteStudyDto> out = new ArrayList<>();
    for (Map<String, Object> a : answers) {
      String uid = str(a.get("StudyInstanceUID"));
      StudyRepository.StudyRef ours = uid == null ? null : held.get(uid);
      out.add(new RemoteStudyDto(uid, str(a.get("PatientID")), str(a.get("PatientName")),
          str(a.get("StudyDate")), str(a.get("StudyDescription")), str(a.get("AccessionNumber")),
          str(a.get("ModalitiesInStudy")), ours != null, str(a.get("StudyTime")), str(a.get("PatientSex")),
          str(a.get("PatientBirthDate")), number(a.get("NumberOfStudyRelatedSeries")),
          number(a.get("NumberOfStudyRelatedInstances")), ours == null ? null : ours.getId(),
          ours == null ? null : ours.getStatus(), ours == null ? null : ours.getPriority()));
    }
    return out;
  }

  /**
   * Brings a study here from a remote node: over its image streaming service when it has one configured, otherwise by
   * asking it to send the study (C-MOVE). Either way the study arrives through normal ingestion.
   */
  public RetrieveJobDto retrieve(String name, String studyInstanceUid, UUID userId) {
    requireRemoteNode(name);
    requireUid(studyInstanceUid);
    StreamRetrievalService.Source source = streams.source(name).orElse(null);
    if (source != null) {
      RetrieveJobDto job = streams.start(source, studyInstanceUid, userId);
      audit.log("DICOM_REMOTE_RETRIEVE", "SUCCESS", userId, "dicom_node", name + ":" + studyInstanceUid, null, null);
      return job;
    }
    String jobId;
    try {
      jobId = orthanc.retrieveStudy(name, studyInstanceUid, orthanc.ownAet());
    } catch (RestClientException e) {
      throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Retrieve could not start: " + e.getMessage());
    }
    audit.log("DICOM_REMOTE_RETRIEVE", "SUCCESS", userId, "dicom_node", name + ":" + studyInstanceUid, null, null);
    return jobStatus(jobId);
  }

  /**
   * Files a study that has just arrived from a remote node and returns our identifier for it, so that it can be opened
   * without waiting for the image store to call it stable. The stable-study notification later only refreshes it.
   */
  public UUID registerReceived(String studyInstanceUid, UUID userId) {
    requireUid(studyInstanceUid);
    String orthancId;
    try {
      orthancId = orthanc.findStudyId(studyInstanceUid).orElseThrow(() -> new ResponseStatusException(
          HttpStatus.NOT_FOUND, "The study has not arrived from the remote server"));
      ingestion.ingest(orthancId);
    } catch (RestClientException e) {
      log.warn("Could not file a retrieved study: {}", e.getMessage());
      throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "The image store did not answer");
    }
    Study study = studyRepo.findByOrthancId(orthancId).orElseThrow(() -> new ResponseStatusException(
        HttpStatus.BAD_GATEWAY, "The study arrived but could not be filed"));
    if (study.getDeletedAt() != null) {
      throw new ResponseStatusException(HttpStatus.CONFLICT,
          "This study was deleted from the platform, so it was not added again");
    }
    audit.log("DICOM_STUDY_RECEIVED", "SUCCESS", userId, "study", study.getId().toString(), null, null);
    return study.getId();
  }

  public RetrieveJobDto jobStatus(String jobId) {
    if (jobId == null || !jobId.matches("[A-Za-z0-9-]{1,64}")) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid job id");
    }
    if (jobId.startsWith(StreamRetrievalService.JOB_PREFIX)) {
      return streams.status(jobId)
          .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Job not found"));
    }
    Map<String, Object> job;
    try {
      job = orthanc.getJob(jobId);
    } catch (HttpClientErrorException.NotFound e) {
      throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Job not found");
    }
    int progress = job.get("Progress") instanceof Number n ? n.intValue() : 0;
    String state = str(job.get("State"));
    String error = "Failure".equals(state) ? str(job.get("ErrorDescription")) : null;
    return new RetrieveJobDto(jobId, state, progress, error, false);
  }

  // ── Helpers ──────────────────────────────────────────────────────────────

  private static void requireUid(String studyInstanceUid) {
    if (studyInstanceUid == null || !studyInstanceUid.matches("[0-9.]{1,64}")) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid StudyInstanceUID");
    }
  }

  /** An IS value as a count; anything else counts as not told. */
  private static Integer number(Object value) {
    String text = value == null ? "" : value.toString().trim();
    return text.matches("[0-9]{1,9}") ? Integer.valueOf(text) : null;
  }

  private void requireRemoteNode(String name) {
    Map<String, Object> cfg = orthanc.getModality(name);
    if (cfg.isEmpty()) {
      throw new ResponseStatusException(HttpStatus.NOT_FOUND, "DICOM node not found: " + name);
    }
    DicomNodeType type = metadataRepo.findById(name).map(DicomNodeMetadata::getNodeType).orElse(null);
    if (!isRemote(type)) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
          "Search and retrieve are only for nodes of type REMOTE_PACS or WORKSTATION");
    }
  }

  private DicomNodeDto toDto(String name, Map<String, Object> cfg) {
    DicomNodeMetadata meta = metadataRepo.findById(name).orElse(null);
    return new DicomNodeDto(
        name,
        str(cfg.getOrDefault("AET", "")),
        str(cfg.getOrDefault("Host", "")),
        cfg.get("Port") instanceof Number n ? n.intValue() : 104,
        meta != null ? meta.getManufacturerLabel() : null,
        meta != null ? meta.getNodeType().name() : "UNKNOWN",
        DicomNodePermissions.fromOrthanc(cfg),
        meta != null ? meta.getLocation() : null,
        meta == null || meta.isAutoSearch(),
        meta != null ? meta.getStreamPort() : null);
  }

  private static boolean isRemote(DicomNodeType type) {
    return type == DicomNodeType.REMOTE_PACS || type == DicomNodeType.WORKSTATION;
  }

  /** Anything but a printer may be a Storage SCP; a node without a recorded role is not ruled out. */
  private static boolean canReceive(DicomNodeMetadata meta) {
    return meta == null || meta.getNodeType() != DicomNodeType.PRINTER;
  }

  /** Orthanc's Manufacturer switches vendor-specific behaviour; only a few values are valid. */
  static String orthancManufacturer(String label) {
    if (label == null) return "Generic";
    String l = label.toLowerCase(Locale.ROOT);
    if (l.startsWith("ge ") || l.equals("ge") || l.contains("general electric")) return "GE";
    if (l.contains("vitrea")) return "Vitrea";
    return "Generic";
  }

  private static String rootMessage(Throwable t) {
    Throwable c = t;
    while (c.getCause() != null) c = c.getCause();
    return c.getMessage() != null ? c.getMessage() : t.getMessage();
  }

  private static String nz(String s) {
    return s == null ? "" : s.trim();
  }

  private static String str(Object o) {
    return o == null ? null : o.toString();
  }

  private static String blankToNull(String s) {
    return s == null || s.isBlank() ? null : s.trim();
  }
}
