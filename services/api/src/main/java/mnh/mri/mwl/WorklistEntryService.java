package mnh.mri.mwl;

import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import mnh.mri.audit.AuditService;
import mnh.mri.fhir.order.FhirOrder;
import mnh.mri.fhir.order.FhirOrderRepository;
import mnh.mri.his.HisOrder;
import mnh.mri.his.HisOrderRepository;
import mnh.mri.his.HisOrderStatus;
import mnh.mri.mwl.dto.CreateWorklistEntryRequest;
import mnh.mri.mwl.dto.WorklistEntryDto;
import mnh.mri.mwl.entity.WorklistEntry;
import mnh.mri.mwl.entity.WorklistSource;
import mnh.mri.mwl.entity.WorklistStatus;
import mnh.mri.mwl.repository.WorklistEntryRepository;
import mnh.mri.study.entity.StudyPriority;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/**
 * Booking, cancelling and listing scanner worklist entries, and importing them from
 * HIS / FHIR orders. Publishing to Orthanc happens in {@link WorklistSyncJob}.
 */
@Service
public class WorklistEntryService {

  private static final Logger log = LoggerFactory.getLogger(WorklistEntryService.class);

  /** Modalities a worklist entry may be booked for. */
  static final Set<String> MODALITIES =
      Set.of("CT", "MR", "CR", "DX", "US", "MG", "XA", "RF", "NM", "PT", "OT");

  private final WorklistEntryRepository repo;
  private final HisOrderRepository hisOrders;
  private final FhirOrderRepository fhirOrders;
  private final AuditService audit;
  private final ApplicationEventPublisher events;
  private final ZoneId zone;
  private final LocalTime defaultHisTime;

  public WorklistEntryService(
      WorklistEntryRepository repo,
      HisOrderRepository hisOrders,
      FhirOrderRepository fhirOrders,
      AuditService audit,
      ApplicationEventPublisher events,
      @Value("${mwl.time-zone:Africa/Dar_es_Salaam}") String timeZone,
      @Value("${mwl.his-default-time:08:00}") String hisDefaultTime,
      @Value("${his.source:stub}") String hisSource,
      @Value("${mwl.publish-ahead-days:7}") long publishAheadDays) {
    this.repo = repo;
    this.hisOrders = hisOrders;
    this.fhirOrders = fhirOrders;
    this.audit = audit;
    this.events = events;
    this.zone = ZoneId.of(timeZone);
    this.defaultHisTime = LocalTime.parse(hisDefaultTime);
    // The stub HIS source invents demo patients; they must never reach real scanners.
    this.importHisOrders = !"stub".equalsIgnoreCase(hisSource);
    this.hisHorizonDays = publishAheadDays;
    if (!importHisOrders) {
      log.warn("HIS source is the stub: HIS orders are NOT imported into the scanner worklist "
          + "(set his.source to a real connector to enable it)");
    }
  }

  private final boolean importHisOrders;
  private final long hisHorizonDays;

  ZoneId zone() {
    return zone;
  }

  // ── Booking ──────────────────────────────────────────────────────────────

  @Transactional
  public WorklistEntryDto create(CreateWorklistEntryRequest req, UUID userId) {
    String modality = req.modality().trim().toUpperCase(Locale.ROOT);
    if (!MODALITIES.contains(modality)) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
          "Unsupported modality " + modality + ". Allowed: " + String.join(", ", MODALITIES.stream().sorted().toList()));
    }
    String patientId = req.patientId().trim();
    if (!DicomIdentifiers.isSafeId(patientId, 64)) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
          "Patient ID may only contain printable characters (no backslash), up to 64");
    }
    String station = blankToNull(req.stationAet());
    if (station != null && !DicomIdentifiers.isAeTitle(station)) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid scanner AE title");
    }
    String name;
    try {
      name = DicomIdentifiers.personName(req.familyName(), req.givenName());
    } catch (IllegalArgumentException e) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, e.getMessage());
    }

    WorklistEntry e = new WorklistEntry();
    e.setSource(WorklistSource.MANUAL);
    e.setPatientId(patientId);
    e.setPatientName(name);
    e.setPatientBirthDate(req.birthDate());
    e.setPatientSex(req.sex());
    e.setModality(modality);
    e.setStationAet(station);
    e.setScheduledStart(req.scheduledStart() != null ? req.scheduledStart() : Instant.now());
    e.setProcedureDescription(req.procedureDescription().trim());
    e.setReferringPhysician(blankToNull(req.referringPhysician()));
    e.setPriority(req.priority() != null ? req.priority() : StudyPriority.ROUTINE);
    e.setCreatedBy(userId);
    assignIdentifiers(e, null);
    WorklistEntry saved = repo.save(e);

    audit.log("WORKLIST_ENTRY_CREATED", "SUCCESS", userId, "worklist_entry", saved.getId().toString(), null, null);
    log.info("Worklist entry {} booked: accession={} modality={} priority={}", saved.getId(),
        saved.getAccessionNumber(), modality, saved.getPriority());

    // STAT / URGENT orders must reach scanners within seconds — trigger an immediate sync
    // instead of waiting for the next 8-second scheduled cycle.
    if (saved.getPriority() == StudyPriority.STAT || saved.getPriority() == StudyPriority.URGENT) {
      events.publishEvent(new SyncNowEvent(this));
    }

    return WorklistEntryDto.from(saved);
  }

  /**
   * Cancels an open entry. It is withdrawn from the scanners by the sync job; a completed
   * entry cannot be cancelled.
   */
  @Transactional
  public WorklistEntryDto cancel(UUID id, String reason, UUID userId) {
    WorklistEntry e = repo.findById(id)
        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Worklist entry not found"));
    if (!e.isOpen()) {
      throw new ResponseStatusException(HttpStatus.CONFLICT,
          "Only scheduled entries can be cancelled (this one is " + e.getStatus() + ")");
    }
    e.setStatus(WorklistStatus.CANCELLED);
    e.setCancelReason(reason.trim());
    WorklistEntry saved = repo.save(e);
    audit.log("WORKLIST_ENTRY_CANCELLED", "SUCCESS", userId, "worklist_entry", id.toString(), null, null);
    return WorklistEntryDto.from(saved);
  }

  @Transactional(readOnly = true)
  public List<WorklistEntryDto> listForDay(LocalDate day) {
    LocalDate d = day != null ? day : LocalDate.now(zone);
    Instant from = d.atStartOfDay(zone).toInstant();
    Instant to = d.plusDays(1).atStartOfDay(zone).toInstant();
    return repo.findByScheduledStartBetweenOrderByScheduledStartAsc(from, to).stream()
        .map(WorklistEntryDto::from).toList();
  }

  // ── Import from orders ───────────────────────────────────────────────────

  /**
   * Imports HIS and FHIR orders that have no worklist entry yet. Returns how many were added.
   * Deliberately not one transaction: each insert commits on its own, so one bad or duplicate
   * order cannot roll back the others.
   */
  public int importFromOrders() {
    int added = 0;
    LocalDate today = LocalDate.now(zone);
    LocalDate horizon = today.plusDays(hisHorizonDays);
    List<HisOrder> his = importHisOrders
        ? hisOrders.findByStatusAndScheduledDateBetween(HisOrderStatus.SCHEDULED, today, horizon)
        : List.of();
    for (HisOrder o : his) {
      String key = o.getExternalOrderId();
      if (repo.existsBySourceAndSourceOrderId(WorklistSource.HIS, key)) continue;
      added += importOne(WorklistSource.HIS, key, o.getPatientId(), o.getPatientName(),
          o.getOrderedModality(), o.getAccessionNumber(),
          o.getScheduledDate().atTime(defaultHisTime).atZone(zone).toInstant(),
          null, StudyPriority.ROUTINE) ? 1 : 0;
    }
    for (FhirOrder o : fhirOrders.findByStatusOrderByReceivedAtDesc("PENDING")) {
      String key = o.getId().toString();
      if (repo.existsBySourceAndSourceOrderId(WorklistSource.FHIR, key)) continue;
      added += importOne(WorklistSource.FHIR, key, o.getPatientId(), o.getPatientName(),
          o.getModality(), o.getAccessionNumber(), o.getReceivedAt(), o.getRequester(),
          fhirPriority(o.getPriority())) ? 1 : 0;
    }
    if (added > 0) {
      log.info("Imported {} order(s) into the scanner worklist", added);
    }
    return added;
  }

  private boolean importOne(WorklistSource source, String orderId, String patientId, String patientName,
      String modality, String orderAccession, Instant start, String referrer, StudyPriority priority) {
    String mod = modality == null ? "" : modality.trim().toUpperCase(Locale.ROOT);
    if (!MODALITIES.contains(mod) || !DicomIdentifiers.isSafeId(patientId, 64)) {
      log.warn("Order {} {} not imported to worklist: invalid modality '{}' or patient ID", source, orderId, modality);
      return false;
    }
    try {
      WorklistEntry e = new WorklistEntry();
      e.setSource(source);
      e.setSourceOrderId(orderId);
      e.setPatientId(patientId.trim());
      String pn = DicomIdentifiers.personNameFromFreeText(patientName);
      if (pn.length() > 255) {
        log.warn("Order {} {} patient name truncated to 255 chars", source, orderId);
        pn = pn.substring(0, 255);
      }
      e.setPatientName(pn);
      e.setModality(mod);
      e.setScheduledStart(start != null ? start : Instant.now());
      e.setProcedureDescription(mod + " examination");
      String safeReferrer = referrer != null && referrer.length() > 255 ? referrer.substring(0, 255) : referrer;
      e.setReferringPhysician(blankToNull(safeReferrer));
      e.setPriority(priority);
      assignIdentifiers(e, orderAccession);
      repo.saveAndFlush(e);
      return true;
    } catch (IllegalArgumentException | DataIntegrityViolationException ex) {
      log.warn("Order {} {} not imported to worklist: {}", source, orderId, ex.getMessage());
      return false;
    }
  }

  // ── Helpers ──────────────────────────────────────────────────────────────

  /** Keeps a valid, unused accession from the order (so the HIS can match); otherwise generates one. */
  private void assignIdentifiers(WorklistEntry e, String orderAccession) {
    String acc = blankToNull(orderAccession);
    if (acc == null || !DicomIdentifiers.isSafeId(acc, 16) || repo.existsByAccessionNumber(acc)) {
      acc = DicomIdentifiers.accession(repo.nextAccessionSequence(), zone);
    }
    e.setAccessionNumber(acc);
    e.setStudyInstanceUid(DicomIdentifiers.newUid());
  }

  static StudyPriority fhirPriority(String p) {
    if (p == null) return StudyPriority.ROUTINE;
    return switch (p.trim().toLowerCase(Locale.ROOT)) {
      case "stat" -> StudyPriority.STAT;
      case "urgent", "asap" -> StudyPriority.URGENT;
      default -> StudyPriority.ROUTINE;
    };
  }

  private static String blankToNull(String s) {
    return s == null || s.isBlank() ? null : s.trim();
  }
}
