package mnh.mri.burn;

import java.util.Arrays;
import java.util.Optional;

/**
 * How much space files take on an ISO 9660 + Joliet disc, and whether they fit.
 *
 * <p>Every file occupies whole 2,048-byte sectors, each file has two directory records
 * (ISO 9660 and Joliet), and the volume has a fixed system area, volume descriptors and
 * path tables. A 1 % margin covers what this model leaves out (lead-in/out, padding).
 */
public final class DiscCapacity {

  public static final long SECTOR_BYTES = 2048;
  /** System area (32 KiB), descriptors, path tables, root directories and xorriso padding. */
  static final long FIXED_OVERHEAD_BYTES = 4L * 1024 * 1024;
  /** Two directory records per file (ISO 9660 + Joliet), generously rounded. */
  static final long DIRECTORY_BYTES_PER_FILE = 256;

  private DiscCapacity() {}

  /** Exact sector usage of known file sizes, plus filesystem overhead. */
  public static long footprint(long... fileSizes) {
    long sectors = Arrays.stream(fileSizes).map(DiscCapacity::roundUpToSector).sum();
    return withOverhead(sectors, fileSizes.length, Arrays.stream(fileSizes).sum());
  }

  /**
   * Upper-bound estimate when only the total size and file count are known (before the
   * study is exported): assumes every file wastes a whole sector to rounding.
   */
  public static long estimate(long totalBytes, long fileCount) {
    if (totalBytes < 0 || fileCount < 0) {
      throw new IllegalArgumentException("Sizes cannot be negative");
    }
    return withOverhead(totalBytes + fileCount * SECTOR_BYTES, fileCount, totalBytes);
  }

  public static boolean fits(long footprintBytes, DiscMedia media) {
    return footprintBytes <= media.capacityBytes();
  }

  /** Smallest media the footprint fits on, or empty when it is too large for any disc. */
  public static Optional<DiscMedia> smallestFitting(long footprintBytes) {
    return Arrays.stream(DiscMedia.values()).filter(m -> fits(footprintBytes, m)).findFirst();
  }

  /** User-facing reason the footprint does not fit, or empty when it fits. */
  public static Optional<String> refusal(long footprintBytes, DiscMedia media) {
    if (fits(footprintBytes, media)) {
      return Optional.empty();
    }
    String need = humanBytes(footprintBytes);
    return Optional.of(smallestFitting(footprintBytes)
        .map(bigger -> "The study needs about " + need + ", which does not fit on a "
            + media.label() + ". Use a " + bigger.label() + " instead.")
        .orElse("The study needs about " + need + ", more than a " + DiscMedia.DVD.label()
            + " holds. Use 'Download for USB/CD (ZIP)' and copy it to a USB drive."));
  }

  /** Decimal units, as printed on disc packaging (700 MB, 4.7 GB). */
  public static String humanBytes(long bytes) {
    if (bytes >= 1_000_000_000L) {
      return String.format("%.1f GB", bytes / 1e9);
    }
    return String.format("%d MB", Math.max(1, Math.round(bytes / 1e6)));
  }

  private static long roundUpToSector(long size) {
    if (size < 0) {
      throw new IllegalArgumentException("File size cannot be negative");
    }
    return Math.ceilDiv(size, SECTOR_BYTES) * SECTOR_BYTES;
  }

  private static long withOverhead(long sectorBytes, long fileCount, long contentBytes) {
    return sectorBytes + fileCount * DIRECTORY_BYTES_PER_FILE + FIXED_OVERHEAD_BYTES + contentBytes / 100;
  }
}
