package mnh.mri.send.dto;

import java.time.Instant;
import java.util.UUID;
import mnh.mri.send.StudySendJob;

/**
 * A C-STORE job as clients see it. Never the entity: it references the study and the user account (with its password
 * hash). The failure text stays server-side because it quotes internal PACS addresses.
 */
public record StudySendJobDto(
    UUID id, String nodeName, StudySendJob.Status status, Instant createdAt, Instant completedAt) {

  public static StudySendJobDto of(StudySendJob job) {
    return new StudySendJobDto(
        job.getId(), job.getNodeName(), job.getStatus(), job.getCreatedAt(), job.getCompletedAt());
  }
}
