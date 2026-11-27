package mnh.mri.peerreview.repository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import mnh.mri.peerreview.entity.PeerReview;
import mnh.mri.peerreview.entity.PeerReviewStatus;
import org.springframework.data.jpa.repository.JpaRepository;

public interface PeerReviewRepository extends JpaRepository<PeerReview, UUID> {

  Optional<PeerReview> findByReportId(UUID reportId);

  List<PeerReview> findByAssignedToIdAndStatus(UUID assignedToId, PeerReviewStatus status);

  List<PeerReview> findAllByStatus(PeerReviewStatus status);
}
