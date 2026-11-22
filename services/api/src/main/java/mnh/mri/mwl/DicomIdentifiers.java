package mnh.mri.mwl;

import java.math.BigInteger;
import java.nio.ByteBuffer;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.UUID;
import java.util.regex.Pattern;

/** DICOM identifier generation and value-representation checks used by the worklist. */
public final class DicomIdentifiers {

  /** PatientID, AccessionNumber: printable, no backslash (DICOM value separator). */
  private static final Pattern SAFE_ID = Pattern.compile("[\\x21-\\x5B\\x5D-\\x7E][\\x20-\\x5B\\x5D-\\x7E]*");
  /** AE title: up to 16 printable characters, no backslash, no leading/trailing space. */
  private static final Pattern AE_TITLE = Pattern.compile("[\\x21-\\x5B\\x5D-\\x7E]([\\x20-\\x5B\\x5D-\\x7E]{0,14}[\\x21-\\x5B\\x5D-\\x7E])?");
  private static final DateTimeFormatter YYMMDD = DateTimeFormatter.ofPattern("yyMMdd");

  private DicomIdentifiers() {}

  /**
   * A globally unique StudyInstanceUID derived from a random UUID, using the
   * {@code 2.25.<uuid as decimal>} form defined in DICOM PS3.5 B.2 (no registered root needed).
   */
  public static String newUid() {
    UUID u = UUID.randomUUID();
    ByteBuffer bb = ByteBuffer.allocate(16);
    bb.putLong(u.getMostSignificantBits()).putLong(u.getLeastSignificantBits());
    return "2.25." + new BigInteger(1, bb.array());
  }

  /** Accession number {@code MNH<yyMMdd><5-digit sequence>} — 14 characters, within the 16 allowed. */
  public static String accession(long sequence, ZoneId zone) {
    return "MNH" + LocalDate.now(zone).format(YYMMDD) + String.format("%05d", sequence % 100_000);
  }

  public static boolean isSafeId(String value, int maxLength) {
    return value != null && value.length() <= maxLength && SAFE_ID.matcher(value).matches();
  }

  public static boolean isAeTitle(String value) {
    return value != null && AE_TITLE.matcher(value).matches();
  }

  /**
   * DICOM person name {@code FAMILY^GIVEN} from separate parts. Removes characters with a
   * special meaning in PN values ({@code ^ = \}) and control characters from each part.
   */
  public static String personName(String family, String given) {
    String f = cleanNamePart(family);
    String g = cleanNamePart(given);
    if (f.isEmpty() && g.isEmpty()) {
      throw new IllegalArgumentException("A patient name is required");
    }
    return g.isEmpty() ? f : f + "^" + g;
  }

  /** Free-text name from an external order ("Asha Juma") made safe for a PN value. */
  public static String personNameFromFreeText(String name) {
    String cleaned = cleanNamePart(name);
    if (cleaned.isEmpty()) {
      throw new IllegalArgumentException("A patient name is required");
    }
    return cleaned;
  }

  private static String cleanNamePart(String part) {
    if (part == null) {
      return "";
    }
    return part.replaceAll("[\\^=\\\\\\p{Cntrl}]", " ").replaceAll("\\s+", " ").trim();
  }
}
