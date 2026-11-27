package mnh.mri.burn.device;

import java.util.Optional;
import mnh.mri.burn.DiscCapacity;
import mnh.mri.burn.DiscMedia;

/**
 * Decides whether the loaded disc is usable and, if not, what to tell the operator.
 * Shared by every burner so the dialog reads the same on Linux (xorriso) and Windows (agent).
 */
public final class DiscPrompts {

  private DiscPrompts() {}

  /** "CD" up to 700 MB, otherwise "DVD": the plain word the operator looks for on the packet. */
  public static String mediaWord(DiscMedia media) {
    return media == DiscMedia.CD ? "CD" : "DVD";
  }

  /** Operator prompt when the disc cannot be used, or empty when it is a blank disc with room. */
  public static Optional<String> problem(MediaState state, DiscMedia media, long neededBytes) {
    String insert = "Insert a blank " + mediaWord(media) + " — " + DiscCapacity.humanBytes(neededBytes) + " needed";
    if (state == null || !state.present()) {
      return Optional.of(insert);
    }
    if (!state.blank()) {
      return Optional.of("The disc in the drive is not blank. Remove it. " + insert);
    }
    if (state.freeBytes() < neededBytes) {
      String type = state.type() == null || state.type().isBlank() ? "disc" : state.type();
      return Optional.of("The " + type + " in the drive holds only " + DiscCapacity.humanBytes(state.freeBytes())
          + ". Remove it. " + insert);
    }
    return Optional.empty();
  }
}
