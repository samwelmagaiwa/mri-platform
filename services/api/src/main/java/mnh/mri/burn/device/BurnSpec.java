package mnh.mri.burn.device;

import java.nio.file.Path;
import java.util.UUID;
import mnh.mri.burn.DiscMedia;

/**
 * What to burn where.
 *
 * @param jobId          burn job (remote burn stations address their reports by it)
 * @param drive          configured drive id (device path, or burn station name for agents)
 * @param sourceDir      disc root: DICOMDIR, IMAGES/, REPORT.PDF, README.TXT, optional viewer
 * @param volumeId       ISO 9660 volume label, at most 32 upper-case d-characters
 * @param media          media the operator chose
 * @param footprintBytes space the tree needs on the disc
 * @param contentBytes   sum of the file sizes (what verification reads back)
 */
public record BurnSpec(UUID jobId, String drive, Path sourceDir, String volumeId, DiscMedia media,
    long footprintBytes, long contentBytes) {}
