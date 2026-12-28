package mnh.mri.mwl;

import java.util.EnumSet;
import java.util.Optional;
import java.util.Set;
import mnh.mri.fhir.order.FhirOrder;
import mnh.mri.fhir.order.FhirOrderRepository;
import mnh.mri.mwl.entity.WorklistEntry;
import mnh.mri.mwl.entity.WorklistStatus;
import mnh.mri.mwl.repository.WorklistEntryRepository;
import mnh.mri.study.entity.StudyPriority;
import org.springframework.stereotype.Component;

/**
 * The priority an arriving study takes from the order it fulfils: its scanner worklist booking, matched like
 * {@link WorklistSyncJob} does (StudyInstanceUID, then accession number), else a waiting FHIR order with the same
 * accession number (orders that never reached the worklist). HIS orders carry no priority.
 */
@Component
public class OrderPriorityResolver {

  /** Bookings still waiting for their images. A completed one belongs to an earlier study (a split or a re-send). */
  private static final Set<WorklistStatus> OPEN = EnumSet.of(WorklistStatus.SCHEDULED, WorklistStatus.PUBLISHED);

  private final WorklistEntryRepository entries;
  private final FhirOrderRepository fhirOrders;

  public OrderPriorityResolver(WorklistEntryRepository entries, FhirOrderRepository fhirOrders) {
    this.entries = entries;
    this.fhirOrders = fhirOrders;
  }

  /** ROUTINE when the study matches no order, or its identity is not known yet (both arguments null). */
  public StudyPriority priorityOf(String studyInstanceUid, String accessionNumber) {
    return booking(studyInstanceUid, accessionNumber)
        .map(WorklistEntry::getPriority)
        .or(() -> waitingFhirOrder(accessionNumber).map(o -> WorklistEntryService.fhirPriority(o.getPriority())))
        .orElse(StudyPriority.ROUTINE);
  }

  private Optional<WorklistEntry> booking(String studyInstanceUid, String accessionNumber) {
    Optional<WorklistEntry> byUid = studyInstanceUid == null
        ? Optional.empty()
        : entries.findByStudyInstanceUidAndStatusIn(studyInstanceUid, OPEN);
    if (byUid.isPresent() || isBlank(accessionNumber)) {
      return byUid;
    }
    return entries.findFirstByAccessionNumberAndStatusIn(accessionNumber, OPEN);
  }

  private Optional<FhirOrder> waitingFhirOrder(String accessionNumber) {
    return isBlank(accessionNumber)
        ? Optional.empty()
        : fhirOrders.findFirstByAccessionNumberAndStatusOrderByReceivedAtDesc(accessionNumber, "PENDING");
  }

  private static boolean isBlank(String s) {
    return s == null || s.isBlank();
  }
}
