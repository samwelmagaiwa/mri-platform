package mnh.mri.fhir.order;

import ca.uhn.fhir.context.FhirContext;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import mnh.mri.study.entity.Study;
import mnh.mri.study.repository.StudyRepository;
import org.hl7.fhir.r4.model.ServiceRequest;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class FhirOrderService {

  private static final Logger log = LoggerFactory.getLogger(FhirOrderService.class);

  private final FhirOrderRepository orderRepo;
  private final StudyRepository studyRepo;
  private final FhirContext fhirCtx;

  public FhirOrderService(FhirOrderRepository orderRepo, StudyRepository studyRepo,
      FhirContext fhirCtx) {
    this.orderRepo = orderRepo;
    this.studyRepo = studyRepo;
    this.fhirCtx = fhirCtx;
  }

  /** Ingest a FHIR ServiceRequest (from webhook or manual import). */
  @Transactional
  public FhirOrder ingest(ServiceRequest sr) {
    String requestId = sr.getIdElement().getIdPart();
    if (orderRepo.findByFhirRequestId(requestId).isPresent()) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, "Order already ingested: " + requestId);
    }

    FhirOrder order = new FhirOrder();
    order.setFhirRequestId(requestId);

    if (sr.hasIdentifier()) {
      sr.getIdentifier().stream()
          .filter(id -> "accession".equalsIgnoreCase(id.getSystem()) || id.getSystem() == null)
          .findFirst()
          .ifPresent(id -> order.setAccessionNumber(id.getValue()));
    }

    if (sr.hasSubject() && sr.getSubject().hasReference()) {
      String ref = sr.getSubject().getReference();
      order.setPatientId(ref.contains("/") ? ref.substring(ref.lastIndexOf('/') + 1) : ref);
    }

    if (sr.hasCode() && sr.getCode().hasCoding()) {
      order.setModality(sr.getCode().getCodingFirstRep().getCode());
    }

    if (sr.hasPriority()) {
      order.setPriority(sr.getPriority().toCode());
    }

    if (sr.hasRequester()) {
      order.setRequester(sr.getRequester().getDisplay());
    }

    if (sr.hasNote()) {
      order.setClinicalNotes(sr.getNoteFirstRep().getText());
    }

    FhirOrder saved = orderRepo.save(order);
    log.info("Ingested FHIR order id={} accession={}", saved.getId(), saved.getAccessionNumber());

    // Auto-match to an existing study by accession number
    if (saved.getAccessionNumber() != null) {
      tryMatch(saved);
    }

    return saved;
  }

  @Transactional
  public FhirOrder match(UUID orderId, UUID studyId) {
    FhirOrder order = orderRepo.findById(orderId)
        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Order not found"));
    studyRepo.findById(studyId)
        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Study not found"));
    order.setStudyId(studyId);
    order.setStatus("MATCHED");
    order.setMatchedAt(java.time.Instant.now());
    return orderRepo.save(order);
  }

  @Transactional(readOnly = true)
  public List<FhirOrder> listPending() {
    return orderRepo.findByStatusOrderByReceivedAtDesc("PENDING");
  }

  @Transactional(readOnly = true)
  public List<FhirOrder> listAll() {
    return orderRepo.findAll(org.springframework.data.domain.Sort.by("receivedAt").descending());
  }

  private void tryMatch(FhirOrder order) {
    studyRepo.findByAccessionNumber(order.getAccessionNumber()).ifPresent(study -> {
      order.setStudyId(study.getId());
      order.setStatus("MATCHED");
      order.setMatchedAt(java.time.Instant.now());
      orderRepo.save(order);
      log.info("Auto-matched order {} to study {}", order.getId(), study.getId());
    });
  }
}
