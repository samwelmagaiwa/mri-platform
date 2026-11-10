package mnh.mri.analysis;

import java.time.Instant;
import java.util.UUID;
import mnh.mri.analysis.dto.SuggestedRegionDto;
import mnh.mri.analysis.entity.RegionReviewStatus;
import mnh.mri.analysis.entity.SuggestedRegion;
import mnh.mri.analysis.repository.SuggestedRegionRepository;
import mnh.mri.audit.AuditService;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class RegionReviewService {

  private final SuggestedRegionRepository regionRepo;
  private final AuditService auditService;

  public RegionReviewService(SuggestedRegionRepository regionRepo, AuditService auditService) {
    this.regionRepo = regionRepo;
    this.auditService = auditService;
  }

  /**
   * Review a suggested region: ACCEPTED, EDITED (with updated geometry), or REJECTED (T3-08).
   * This action is advisory — it does NOT modify any report content (T3-10).
   */
  @Transactional
  public SuggestedRegionDto review(UUID regionId, String decision, String editedGeometry, UUID reviewedBy) {
    SuggestedRegion region = regionRepo.findById(regionId)
        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Region not found"));

    RegionReviewStatus newStatus;
    try {
      newStatus = RegionReviewStatus.valueOf(decision.toUpperCase());
    } catch (IllegalArgumentException ex) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
          "Unknown decision: " + decision + ". Valid values: ACCEPTED, EDITED, REJECTED");
    }

    if (newStatus == RegionReviewStatus.PENDING) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
          "Cannot set review status back to PENDING");
    }

    if (newStatus == RegionReviewStatus.EDITED) {
      if (editedGeometry == null || editedGeometry.isBlank()) {
        throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
            "editedGeometry is required when decision is EDITED");
      }
      region.setEditedGeometry(editedGeometry);
    }

    region.setReviewStatus(newStatus);
    region.setReviewedBy(reviewedBy);
    region.setReviewedAt(Instant.now());

    SuggestedRegion saved = regionRepo.save(region);
    auditService.log("REGION_REVIEWED", "SUCCESS", reviewedBy,
        "SUGGESTED_REGION", regionId.toString(), null, null);

    return SuggestedRegionDto.from(saved);
  }
}
