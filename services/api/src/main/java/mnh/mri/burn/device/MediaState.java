package mnh.mri.burn.device;

/**
 * What a drive reports about the loaded disc.
 *
 * @param present   a disc is in the drive
 * @param blank     the disc has never been written
 * @param freeBytes writable space left (0 when unknown or not writable)
 * @param type      media type as the drive names it (e.g. "CD-R", "DVD+R"), may be null
 */
public record MediaState(boolean present, boolean blank, long freeBytes, String type) {

  public static MediaState empty() {
    return new MediaState(false, false, 0, null);
  }
}
