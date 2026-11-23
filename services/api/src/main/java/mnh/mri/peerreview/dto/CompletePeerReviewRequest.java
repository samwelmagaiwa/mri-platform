package mnh.mri.peerreview.dto;

import jakarta.validation.constraints.NotNull;
import mnh.mri.peerreview.entity.PeerReviewStatus;

public record CompletePeerReviewRequest(
    @NotNull PeerReviewStatus outcome,
    String notes
) {}
